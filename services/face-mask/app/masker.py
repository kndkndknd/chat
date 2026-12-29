"""MediaPipe Face Landmarker + short-range detector wrapper.

Only face detection/landmarks/segmentation are used.  No identity
recognition, embedding, or image persistence is performed.
"""

from __future__ import annotations

import base64
import logging
import os
import threading
from dataclasses import dataclass
from typing import Optional, Sequence

import cv2
import mediapipe as mp
import numpy as np

from .detection import (
    FaceBox,
    central_box,
    clamp_box,
    dedupe_boxes,
    head_region,
    make_tiles,
    mask_coverage,
    match_landmark_indices,
)
from .geometry import (
    build_box_ellipse_mask,
    build_face_mask,
    composite_white,
    dilate_mask,
    draw_face_wireframes,
    intersect_with_region,
    inverse_rotation,
    landmark_bbox,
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
    tiled: bool = False


@dataclass
class _FaceTarget:
    box: FaceBox
    landmarks: Optional[Sequence[object]]
    use_landmark_oval: bool
    # _build_targets で作った楕円マスクを保持し、mask() での再計算を避ける。
    oval_mask: Optional[np.ndarray] = None


class FaceMasker:
    def __init__(
        self,
        model_path: str,
        max_faces: int = 8,
        min_detection_confidence: float = 0.35,
        min_presence_confidence: float = 0.35,
        detector_model_path: Optional[str] = None,
        tile_size: int = 240,
        tile_step: float = 0.75,
        tile_min_confidence: float = 0.7,
        min_face_coverage: float = 0.9,
        head_region_scale: float = 2.5,
        head_region_min: int = 160,
        head_mask_dilation: int = 5,
    ) -> None:
        if not os.path.isfile(model_path):
            raise FileNotFoundError(f"model not found: {model_path}")

        if detector_model_path is None:
            detector_model_path = os.getenv(
                "FACEMASK_DETECTOR_MODEL",
                "/models/blaze_face_short_range.tflite",
            )
        if not os.path.isfile(detector_model_path):
            raise FileNotFoundError(
                f"face detector model not found: {detector_model_path}"
            )

        self._lock = threading.Lock()
        self._max_faces = max(1, int(max_faces))
        self._tile_size = max(1, int(tile_size))
        self._tile_step = min(1.0, max(0.1, float(tile_step)))
        self._tile_min_confidence = min(
            1.0,
            max(0.0, float(tile_min_confidence)),
        )
        self._min_face_coverage = min(1.0, max(0.0, float(min_face_coverage)))
        self._head_region_scale = max(1.0, float(head_region_scale))
        self._head_region_min = max(1, int(head_region_min))
        self._head_mask_dilation = max(1, int(head_mask_dilation))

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

        detector_options = mp.tasks.vision.FaceDetectorOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=detector_model_path),
            running_mode=mp.tasks.vision.RunningMode.IMAGE,
            min_detection_confidence=float(min_detection_confidence),
        )
        self._detector = mp.tasks.vision.FaceDetector.create_from_options(
            detector_options
        )

        # The selfie model is bundled with the pinned mediapipe wheel.  It is
        # used only to obtain a person mask for profile/small faces; it is not
        # stored or sent anywhere.
        self._segmenter = mp.solutions.selfie_segmentation.SelfieSegmentation(
            model_selection=1
        )

    def close(self) -> None:
        for model in (self._landmarker, self._detector, self._segmenter):
            close = getattr(model, "close", None)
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
        rgb = np.ascontiguousarray(cv2.cvtColor(upright, cv2.COLOR_BGR2RGB))

        # FaceLandmarker, FaceDetector and SelfieSegmentation are not
        # documented as thread-safe.  The sidecar runs one worker and
        # serializes inference in a single critical section here.
        with self._lock:
            detection = self._landmarker.detect(
                mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            )
            landmarks_faces = list(getattr(detection, "face_landmarks", None) or [])
            boxes, tiled = self._detect_boxes_locked(upright, rgb)
            targets = self._build_targets(boxes, landmarks_faces, width, height, opts)
            faces_detected = len(targets)
            needs_head_mask = (
                faces_detected > 0
                and not opts.detect_only
                and any(not target.use_landmark_oval for target in targets)
            )
            person_mask: np.ndarray | None = None
            if needs_head_mask:
                segmentation = self._segmenter.process(rgb)
                segmentation_mask = getattr(segmentation, "segmentation_mask", None)
                if segmentation_mask is not None:
                    segmentation_mask = np.asarray(segmentation_mask)
                    if segmentation_mask.ndim == 3:
                        segmentation_mask = segmentation_mask[..., 0]
                    person_mask = np.where(segmentation_mask > 0.5, 255, 0).astype(
                        np.uint8
                    )

        if faces_detected == 0:
            return MaskResult(
                faces_detected=0,
                masked=False,
                image_base64=None,
                width=width,
                height=height,
                rotation_used=rotation_used,
                tiled=tiled,
            )

        if opts.detect_only:
            return MaskResult(
                faces_detected=faces_detected,
                masked=False,
                image_base64=None,
                width=width,
                height=height,
                rotation_used=rotation_used,
                tiled=tiled,
            )

        combined = np.zeros((upright.shape[0], upright.shape[1]), dtype=np.uint8)
        wireframe_faces: list[Sequence[object]] = []

        for target in targets:
            face_mask: np.ndarray | None = None
            if target.use_landmark_oval and target.landmarks is not None:
                oval = target.oval_mask
                if oval is None:
                    # FaceLandmarker だけが検出した顔はここで楕円マスクを作る。
                    oval = build_face_mask(
                        upright.shape,
                        target.landmarks,
                        upper_arch_inset=opts.upper_arch_inset,
                        expand_ratio=opts.expand_ratio,
                    )
                if oval is not None and mask_coverage(
                    oval, target.box
                ) >= self._min_face_coverage:
                    face_mask = oval
            if face_mask is None:
                face_mask = self._build_head_mask(
                    person_mask,
                    target.box,
                    upright.shape,
                )
            combined = cv2.bitwise_or(combined, face_mask)
            if target.landmarks is not None:
                wireframe_faces.append(target.landmarks)

        if int(combined.max()) == 0:
            return MaskResult(
                faces_detected=faces_detected,
                masked=False,
                image_base64=None,
                width=width,
                height=height,
                rotation_used=rotation_used,
                tiled=tiled,
            )

        # 白抜きとワイヤーフレームを検出時の向きで合成し、最後に元の向きへ戻す。
        # 90/270度の回転は cv2.rotate のため画素の再補間は発生しない。
        masked = composite_white(upright, combined)
        wireframe_applied = False
        if opts.wireframe:
            candidate = masked.copy()
            try:
                # 白抜きできた顔にだけ描く。マスク生成に失敗した顔へ線を描くと、
                # 白抜きされていない顔の輪郭がそのまま残ってしまう。
                drawn = draw_face_wireframes(candidate, wireframe_faces)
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
            tiled=tiled,
        )

    def _detect_boxes_locked(
        self,
        upright: np.ndarray,
        rgb: np.ndarray,
    ) -> tuple[list[FaceBox], bool]:
        """Detect face boxes on the full frame, then on tiles if needed.

        The caller must hold ``self._lock``.
        """
        height, width = upright.shape[:2]
        result = self._detector.detect(
            mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
        )
        boxes = [
            clamp_box(
                detection.bounding_box.origin_x,
                detection.bounding_box.origin_y,
                detection.bounding_box.width,
                detection.bounding_box.height,
                width,
                height,
                float(detection.categories[0].score)
                if detection.categories
                else 0.0,
            )
            for detection in result.detections
        ]
        boxes = dedupe_boxes(boxes)
        if boxes:
            return boxes, False
        return dedupe_boxes(self._detect_tiles_locked(upright)), True

    def _detect_tiles_locked(self, upright: np.ndarray) -> list[FaceBox]:
        """Run the short-range detector over overlapping tiles.

        The caller must hold ``self._lock``.
        """
        height, width = upright.shape[:2]
        boxes: list[FaceBox] = []
        for x, y, tile_width, tile_height in make_tiles(
            width,
            height,
            self._tile_size,
            self._tile_step,
        ):
            crop = upright[y : y + tile_height, x : x + tile_width]
            if crop.size == 0:
                continue
            crop_rgb = np.ascontiguousarray(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB))
            result = self._detector.detect(
                mp.Image(image_format=mp.ImageFormat.SRGB, data=crop_rgb)
            )
            for detection in result.detections:
                score = (
                    float(detection.categories[0].score)
                    if detection.categories
                    else 0.0
                )
                if score < self._tile_min_confidence:
                    continue
                box = detection.bounding_box
                boxes.append(
                    clamp_box(
                        x + box.origin_x,
                        y + box.origin_y,
                        box.width,
                        box.height,
                        width,
                        height,
                        score,
                    )
                )
        return boxes

    def _build_targets(
        self,
        boxes: list[FaceBox],
        landmarks_faces: list[Sequence[object]],
        width: int,
        height: int,
        opts: MaskOptions,
    ) -> list[_FaceTarget]:
        landmark_boxes = [
            landmark_bbox(landmarks, width, height) for landmarks in landmarks_faces
        ]
        matches = match_landmark_indices(boxes, landmark_boxes)
        targets: list[_FaceTarget] = []
        used: set[int] = set()

        for box, index in zip(boxes, matches):
            target = _FaceTarget(box=box, landmarks=None, use_landmark_oval=False)
            if index is not None:
                landmarks = landmarks_faces[index]
                used.add(index)
                oval = build_face_mask(
                    (height, width),
                    landmarks,
                    upper_arch_inset=opts.upper_arch_inset,
                    expand_ratio=opts.expand_ratio,
                )
                use_oval = oval is not None and mask_coverage(
                    oval, box
                ) >= self._min_face_coverage
                target = _FaceTarget(
                    box=box,
                    landmarks=landmarks,
                    use_landmark_oval=use_oval,
                    oval_mask=oval if use_oval else None,
                )
            targets.append(target)

        # FaceLandmarker found a face that the detector box list missed.
        # Keep it rather than dropping a face.
        for index, landmarks in enumerate(landmarks_faces):
            if index in used:
                continue
            box = landmark_boxes[index]
            if box.area <= 0:
                continue
            targets.append(
                _FaceTarget(
                    box=box,
                    landmarks=landmarks,
                    use_landmark_oval=True,
                )
            )
        return targets

    def _build_head_mask(
        self,
        person_mask: np.ndarray | None,
        box: FaceBox,
        shape: tuple[int, ...],
    ) -> np.ndarray:
        """Build a profile-safe head mask for one detected face.

        The short-range detector's box is biased toward the visible cheek in
        profile views, so a box-sized ellipse leaves the nose and mouth.  The
        selfie person mask follows the whole head; it is limited to a generous
        head region to avoid masking the rest of the body.  If segmentation is
        unavailable, a deliberately large ellipse is the last resort.
        """
        height, width = int(shape[0]), int(shape[1])
        head = np.zeros((height, width), dtype=np.uint8)
        if person_mask is not None:
            region = head_region(
                box,
                width,
                height,
                self._head_region_scale,
                self._head_region_min,
            )
            head = intersect_with_region(person_mask, region)
            head = dilate_mask(head, self._head_mask_dilation)

        # The detector box includes the visible ear/cheek, where the person
        # mask can be noisy.  Require the central face area to be covered
        # before accepting the head mask; only then fall back to an ellipse.
        if mask_coverage(head, central_box(box, 0.2)) < self._min_face_coverage:
            head = cv2.bitwise_or(
                head,
                build_box_ellipse_mask(shape, box, diameter_scale=2.2),
            )
        return head
