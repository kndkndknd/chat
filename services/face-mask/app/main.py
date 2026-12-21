"""HTTP entrypoint for the local face-mask sidecar.

This service is intentionally small: it receives one JPEG, returns a
white-masked JPEG (or just a face count), and never stores images.
It is expected to be reachable only on 127.0.0.1 / a private Docker network.
"""

from __future__ import annotations

import base64
import binascii
import logging
import os
import time
from typing import Optional

import cv2
import numpy as np
from fastapi import FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .masker import FaceMasker, MaskError, MaskOptions

PROTOCOL_VERSION = 1
MAX_REQUEST_ID_LENGTH = 128
MAX_BASE64_BYTES = int(os.getenv("FACE_MASK_MAX_BASE64_BYTES", str(28 * 1024 * 1024)))
MAX_PIXELS = int(os.getenv("FACE_MASK_MAX_PIXELS", str(16_000_000)))
MODEL_PATH = os.getenv("FACE_MASK_MODEL", "/models/face_landmarker.task")
DETECTOR_MODEL_PATH = os.getenv(
    "FACE_MASK_DETECTOR_MODEL",
    "/models/blaze_face_short_range.tflite",
)
MAX_FACES = int(os.getenv("FACE_MASK_MAX_FACES", "8"))
MIN_CONFIDENCE = float(os.getenv("FACE_MASK_MIN_CONFIDENCE", "0.5"))
TILE_SIZE = int(os.getenv("FACE_MASK_TILE_SIZE", "240"))
TILE_STEP = float(os.getenv("FACE_MASK_TILE_STEP", "0.75"))
TILE_MIN_CONFIDENCE = float(os.getenv("FACE_MASK_TILE_MIN_CONFIDENCE", "0.7"))
MIN_FACE_COVERAGE = float(os.getenv("FACE_MASK_MIN_FACE_COVERAGE", "0.9"))
HEAD_REGION_SCALE = float(os.getenv("FACE_MASK_HEAD_REGION_SCALE", "2.5"))
HEAD_REGION_MIN = int(os.getenv("FACE_MASK_HEAD_REGION_MIN", "160"))
HEAD_MASK_DILATION = int(os.getenv("FACE_MASK_HEAD_MASK_DILATION", "5"))
SIDECAR_TOKEN = os.getenv("FACE_MASK_SIDECAR_TOKEN", "").strip()

logging.basicConfig(
    level=os.getenv("FACE_MASK_LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("face-mask")


class ImagePayload(BaseModel):
    mimeType: str
    base64: str


class MaskOptionsIn(BaseModel):
    upperArchInset: float = Field(default=0.20, ge=0.0, le=0.45)
    expandRatio: float = Field(default=0.02, ge=0.0, le=0.1)
    jpegQuality: int = Field(default=90, ge=1, le=100)
    detectOnly: bool = False
    wireframe: bool = False


class MaskRequest(BaseModel):
    protocolVersion: int
    requestId: str
    image: ImagePayload
    rotation: int = 0
    options: MaskOptionsIn = MaskOptionsIn()


masker = FaceMasker(
    MODEL_PATH,
    max_faces=MAX_FACES,
    min_detection_confidence=MIN_CONFIDENCE,
    min_presence_confidence=MIN_CONFIDENCE,
    detector_model_path=DETECTOR_MODEL_PATH,
    tile_size=TILE_SIZE,
    tile_step=TILE_STEP,
    tile_min_confidence=TILE_MIN_CONFIDENCE,
    min_face_coverage=MIN_FACE_COVERAGE,
    head_region_scale=HEAD_REGION_SCALE,
    head_region_min=HEAD_REGION_MIN,
    head_mask_dilation=HEAD_MASK_DILATION,
)

app = FastAPI(title="face-mask sidecar", version="0.1.0")


def error_response(
    status_code: int,
    code: str,
    message: str,
    request_id: Optional[str] = None,
) -> JSONResponse:
    body = {
        "protocolVersion": PROTOCOL_VERSION,
        "ok": False,
        "error": {"code": code, "message": message},
    }
    if request_id:
        body["requestId"] = request_id
    return JSONResponse(status_code=status_code, content=body)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(
    _request: Request,
    exc: RequestValidationError,
) -> JSONResponse:
    logger.info("validation error: %s", exc.errors())
    return error_response(400, "INVALID_REQUEST", "request body is invalid")


@app.exception_handler(MaskError)
async def mask_error_handler(_request: Request, exc: MaskError) -> JSONResponse:
    return error_response(exc.status_code, exc.code, exc.message)


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "protocolVersion": PROTOCOL_VERSION,
        "model": "mediapipe-face-landmarker",
        "modelVersion": "float16-1",
        "ready": True,
        "maxFaces": MAX_FACES,
        "wireframe": True,
        "tiledDetection": True,
        "segmentation": True,
        "detectorModel": "blaze-face-short-range",
    }


@app.post("/v1/mask")
def mask_endpoint(
    request: MaskRequest,
    authorization: Optional[str] = Header(default=None),
) -> dict:
    if SIDECAR_TOKEN and authorization != f"Bearer {SIDECAR_TOKEN}":
        raise MaskError("UNAUTHORIZED", "a valid sidecar token is required", 401)
    if request.protocolVersion != PROTOCOL_VERSION:
        raise MaskError(
            "UNSUPPORTED_PROTOCOL_VERSION",
            f"protocolVersion must be {PROTOCOL_VERSION}",
            400,
        )
    if not (1 <= len(request.requestId) <= MAX_REQUEST_ID_LENGTH):
        raise MaskError(
            "INVALID_REQUEST",
            f"requestId must be between 1 and {MAX_REQUEST_ID_LENGTH} characters",
            400,
        )
    if request.image.mimeType != "image/jpeg":
        raise MaskError("UNSUPPORTED_MIME_TYPE", "only image/jpeg is supported", 422)
    if not request.image.base64:
        raise MaskError("INVALID_REQUEST", "image.base64 is required", 400)

    base64_bytes = request.image.base64.encode("ascii", errors="ignore")
    if len(base64_bytes) > MAX_BASE64_BYTES:
        raise MaskError("INPUT_TOO_LARGE", "image base64 exceeds the size limit", 413)

    try:
        jpeg_bytes = base64.b64decode(request.image.base64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise MaskError("DECODE_FAILED", "image.base64 is not valid base64", 422) from exc
    if not jpeg_bytes:
        raise MaskError("DECODE_FAILED", "image is empty", 422)

    probe = cv2.imdecode(np.frombuffer(jpeg_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    if probe is None:
        raise MaskError("DECODE_FAILED", "failed to decode the JPEG image", 422)
    height, width = probe.shape[:2]
    if width * height > MAX_PIXELS:
        raise MaskError("IMAGE_TOO_LARGE", "image pixel count exceeds the limit", 413)

    options = MaskOptions(
        upper_arch_inset=request.options.upperArchInset,
        expand_ratio=request.options.expandRatio,
        jpeg_quality=request.options.jpegQuality,
        detect_only=request.options.detectOnly,
        wireframe=request.options.wireframe,
    )

    started = time.perf_counter()
    result = masker.mask(jpeg_bytes, request.rotation, options)
    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 1)

    response: dict = {
        "protocolVersion": PROTOCOL_VERSION,
        "requestId": request.requestId,
        "ok": True,
        "facesDetected": result.faces_detected,
        "masked": result.masked,
        "wireframe": result.wireframe,
        "tiled": result.tiled,
        "rotationUsed": result.rotation_used,
        "processingMs": elapsed_ms,
    }
    if result.masked and result.image_base64:
        response["image"] = {
            "mimeType": "image/jpeg",
            "base64": result.image_base64,
            "width": result.width,
            "height": result.height,
        }

    logger.info(
        "requestId=%s faces=%d masked=%s tiled=%s rotation=%d ms=%.1f",
        request.requestId,
        result.faces_detected,
        result.masked,
        result.tiled,
        result.rotation_used,
        elapsed_ms,
    )
    return response
