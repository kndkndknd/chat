"""MediaPipe Face Landmarker wrapper.

Only face detection/landmarks are used.  No identity recognition, embedding,
or image persistence is performed.
"""

from __future__ import annotations

import base64
import logging
import os
import threading
from dataclasses import dataclass
from typing import Optional

import cv2
import mediapipe as mp
import numpy as np

from .geometry import (
    build_face_mask,
    composite_white,
    draw_face_wireframes,
    inverse_rotation,
    normalize_rotation,
    rotate_image,
)

logger = logging.getLogger("face-mask")


class MaskError(Exception):
    def __init__(self, code: str, message: str, status_code: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True)
class MaskOptions:
    upper_arch_inset: float = 0.20
    expand_ratio: float = 0.02
    jpeg_quality: int = 90
    detect_only: bool = False
    wireframe: bool = False


@dataclass(frozen=True)
class MaskResult:
    faces_detected: int
    masked: bool
    image_base64: Optional[str]
    width: int
    height: int
    rotation_used: int
    wireframe: bool = False


class FaceMasker:
    def __init__(
        self,
        model_path: str,
        max_faces: int = 8,
        min_detection_confidence: float = 0.35,
        min_presence_confidence: float = 0.35,
    ) -> None:
        if not os.path.isfile(model_path):
            raise FileNotFoundError(f"model not found: {model_path}")

        self._lock = threading.Lock()
        self._max_faces = max(1, int(max_faces))
        base_options = mp.tasks.BaseOptions(model_asset_path=model_path)
        options = mp.tasks.vision.FaceLandmarkerOptions(
            base_options=base_options,
            running_mode=mp.tasks.vision.RunningMode.IMAGE,
            num_faces=self._max_faces,
            output_face_blendshapes=False,
            output_facial_transformation_matrixes=False,
            min_face_detection_confidence=float(min_detection_confidence),
            min_face_presence_confidence=float(min_presence_confidence),
        )
        self._landmarker = mp.tasks.vision.FaceLandmarker.create_from_options(options)

    def close(self) -> None:
        close = getattr(self._landmarker, "close", None)
        if callable(close):
            close()

    def mask(
        self,
        jpeg_bytes: bytes,
        rotation: object = 0,
        options: MaskOptions | None = None,
    ) -> MaskResult:
        opts = options or MaskOptions()
        try:
            rotation_used = normalize_rotation(rotation)
        except ValueError as exc:
            raise MaskError("INVALID_REQUEST", str(exc), 400) from exc

        image = cv2.imdecode(np.frombuffer(jpeg_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        if image is None or image.size == 0:
            raise MaskError("DECODE_FAILED", "failed to decode the JPEG image", 422)

        height, width = image.shape[:2]
        upright = rotate_image(image, rotation_used)
        rgb = cv2.cvtColor(upright, cv2.COLOR_BGR2RGB)
        mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))

        # FaceLandmarker is not documented as thread-safe.  The sidecar runs
        # one worker and serializes inference here.
        with self._lock:
            detection = self._landmarker.detect(mp_image)

        faces = getattr(detection, "face_landmarks", None) or []
        faces_detected = len(faces)
        if faces_detected == 0:
            return MaskResult(
                faces_detected=0,
                masked=False,
                image_base64=None,
                width=width,
                height=height,
                rotation_used=rotation_used,
            )

        if opts.detect_only:
            return MaskResult(
                faces_detected=faces_detected,
                masked=False,
                image_base64=None,
                width=width,
                height=height,
                rotation_used=rotation_used,
            )

        combined = np.zeros((upright.shape[0], upright.shape[1]), dtype=np.uint8)
        masked_faces = []
        for landmarks in faces:
            mask = build_face_mask(
                upright.shape,
                landmarks,
                upper_arch_inset=opts.upper_arch_inset,
                expand_ratio=opts.expand_ratio,
            )
            if mask is not None:
                combined = cv2.bitwise_or(combined, mask)
                masked_faces.append(landmarks)

        if int(combined.max()) == 0:
            return MaskResult(
                faces_detected=faces_detected,
                masked=False,
                image_base64=None,
                width=width,
                height=height,
                rotation_used=rotation_used,
            )

        # 白抜きとワイヤーフレームを検出時の向きで合成し、最後に元の向きへ戻す。
        # 90/270度の回転は cv2.rotate のため画素の再補間は発生しない。
        masked = composite_white(upright, combined)
        wireframe_applied = False
        if opts.wireframe:
            candidate = masked.copy()
            try:
                # 白抜きできた顔だけに描く。マスク生成に失敗した顔へ線を描くと、
                # 白抜きされていない顔の輪郭がそのまま残ってしまう。
                drawn = draw_face_wireframes(candidate, masked_faces)
                if drawn > 0:
                    masked = candidate
                    wireframe_applied = True
            except Exception:  # noqa: BLE001
                # ワイヤーフレームは装飾。描画失敗で白抜き自体を失敗させない。
                logger.exception("wireframe drawing failed; returning plain mask")

        masked = rotate_image(masked, inverse_rotation(rotation_used))

        quality = max(1, min(100, int(opts.jpeg_quality)))
        ok, encoded = cv2.imencode(
            ".jpg",
            masked,
            [int(cv2.IMWRITE_JPEG_QUALITY), quality],
        )
        if not ok:
            raise MaskError("ENCODE_FAILED", "failed to encode the JPEG image", 500)

        return MaskResult(
            faces_detected=faces_detected,
            masked=True,
            image_base64=base64.b64encode(encoded.tobytes()).decode("ascii"),
            width=width,
            height=height,
            rotation_used=rotation_used,
            wireframe=wireframe_applied,
        )
