"""Geometry helpers for the MediaPipe face mask.

The sidecar receives the original (possibly sideways) JPEG, rotates it only
for detection, and composites the resulting mask back in the original
orientation.  The face oval indices below are the standard MediaPipe
FaceMesh 468/478 contour ordering.
"""

from __future__ import annotations

from typing import Sequence

import cv2
import numpy as np

from .detection import FaceBox, clamp_box


# MediaPipe FaceMesh face-oval contour, in order.
FACE_OVAL_INDICES: tuple[int, ...] = (
    10,
    338,
    297,
    332,
    284,
    251,
    389,
    356,
    454,
    323,
    361,
    288,
    397,
    365,
    379,
    378,
    400,
    377,
    152,
    148,
    176,
    149,
    150,
    136,
    172,
    58,
    132,
    93,
    234,
    127,
    162,
    21,
    54,
    103,
    67,
    109,
)

# iBUG-68 (face-api.js / FaceLandmarks68) の並びに対応する MediaPipe FaceMesh の
# ランドマーク番号。複数指定は中点を使う。face-api.js の描画グループ
# （顎・眉・鼻・目・口）と同じ順序になるように並べている。
MEDIAPIPE_TO_68: tuple[tuple[int, ...], ...] = (
    # 顎輪郭 (0-16)
    (127,),
    (234,),
    (93,),
    (132, 58),
    (58, 172),
    (136,),
    (150,),
    (176,),
    (152,),
    (400,),
    (379,),
    (365,),
    (397, 288),
    (288, 361),
    (323,),
    (454,),
    (356,),
    # 右眉 (17-21)
    (70,),
    (63,),
    (105,),
    (66,),
    (107,),
    # 左眉 (22-26)
    (336,),
    (296,),
    (334,),
    (293,),
    (300,),
    # 鼻筋と小鼻 (27-35)
    (168, 6),
    (197, 195),
    (5,),
    (4,),
    (75,),
    (97,),
    (2,),
    (326,),
    (305,),
    # 右目 (36-41)
    (33,),
    (160,),
    (158,),
    (133,),
    (153,),
    (144,),
    # 左目 (42-47)
    (362,),
    (385,),
    (387,),
    (263,),
    (373,),
    (380,),
    # 外唇 (48-59)
    (61,),
    (39,),
    (37,),
    (0,),
    (267,),
    (269,),
    (291,),
    (321,),
    (314,),
    (17,),
    (84,),
    (91,),
    # 内唇 (60-67)
    (78,),
    (81,),
    (13,),
    (311,),
    (308,),
    (402,),
    (14,),
    (178,),
)

# face-api.js の DrawFaceLandmarks と同じ線のまとまり。
# (開始, 終了, 閉じる) のインデックス範囲。
WIREFRAME_GROUPS: tuple[tuple[int, int, bool], ...] = (
    (0, 17, False),   # jaw outline
    (17, 22, False),  # right eyebrow
    (22, 27, False),  # left eyebrow
    (27, 36, False),  # nose
    (36, 42, True),   # right eye
    (42, 48, True),   # left eye
    (48, 68, True),   # mouth (outer + inner)
)

# face-api.js の既定色。OpenCV は BGR 順。
WIREFRAME_LINE_COLOR = (255, 255, 0)  # RGB (0, 255, 255)
WIREFRAME_POINT_COLOR = (255, 0, 255)  # RGB (255, 0, 255)
WIREFRAME_LINE_WIDTH = 1
WIREFRAME_POINT_RADIUS = 2

VALID_ROTATIONS = (0, 90, 270)


def normalize_rotation(value: object) -> int:
    """Return 0 / 90 / 270, rejecting booleans and other values."""
    if isinstance(value, bool):
        raise ValueError("rotation must be 0, 90 or 270")
    try:
        rotation = int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError) as exc:
        raise ValueError("rotation must be 0, 90 or 270") from exc
    if rotation not in VALID_ROTATIONS:
        raise ValueError("rotation must be 0, 90 or 270")
    return rotation


def inverse_rotation(rotation: int) -> int:
    if rotation == 0:
        return 0
    if rotation == 90:
        return 270
    if rotation == 270:
        return 90
    raise ValueError("rotation must be 0, 90 or 270")


def rotate_image(image: np.ndarray, rotation: int) -> np.ndarray:
    """Apply a clockwise rotation used for detection."""
    if rotation == 0:
        return image
    if rotation == 90:
        return cv2.rotate(image, cv2.ROTATE_90_CLOCKWISE)
    if rotation == 270:
        return cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE)
    raise ValueError("rotation must be 0, 90 or 270")


def face_oval_points(
    landmarks: Sequence[object],
    width: int,
    height: int,
) -> list[tuple[int, int]]:
    points: list[tuple[int, int]] = []
    for index in FACE_OVAL_INDICES:
        if index >= len(landmarks):
            continue
        landmark = landmarks[index]
        x = int(round(float(landmark.x) * width))  # type: ignore[attr-defined]
        y = int(round(float(landmark.y) * height))  # type: ignore[attr-defined]
        points.append((x, y))
    return points


def build_face_mask(
    shape: tuple[int, ...],
    landmarks: Sequence[object],
    upper_arch_inset: float = 0.12,
    expand_ratio: float = 0.02,
) -> np.ndarray | None:
    """Build a white-fill mask for one face.

    ``upper_arch_inset`` lowers the upper half of the face oval toward the
    eyebrow line.  0 keeps the full face oval; 0.12 is a reasonable starting
    point for the existing Swift-like look.
    """
    height, width = int(shape[0]), int(shape[1])
    points = face_oval_points(landmarks, width, height)
    if len(points) < 3:
        return None

    polygon = np.asarray(points, dtype=np.float32)
    min_y = float(polygon[:, 1].min())
    max_y = float(polygon[:, 1].max())
    center_y = (min_y + max_y) / 2.0
    face_width = max(1.0, float(polygon[:, 0].max() - polygon[:, 0].min()))

    inset = max(0.0, min(0.45, float(upper_arch_inset)))
    upper = polygon[:, 1] < center_y
    polygon[upper, 1] = center_y - (center_y - polygon[upper, 1]) * (1.0 - inset)
    polygon = np.round(polygon).astype(np.int32)

    mask = np.zeros((height, width), dtype=np.uint8)
    cv2.fillPoly(mask, [polygon], 255, lineType=cv2.LINE_AA)

    # Expand slightly so the whiteout covers the jaw/face border.
    kernel_px = max(3, int(round(face_width * float(expand_ratio))))
    if kernel_px % 2 == 0:
        kernel_px += 1
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kernel_px, kernel_px))
    return cv2.dilate(mask, kernel, iterations=1)


def landmark_bbox(
    landmarks: Sequence[object],
    width: int,
    height: int,
) -> FaceBox:
    """Return the face-oval bounding box for one landmark set."""
    points = face_oval_points(landmarks, width, height)
    if len(points) < 3:
        points = [
            (
                int(round(float(landmark.x) * width)),  # type: ignore[attr-defined]
                int(round(float(landmark.y) * height)),  # type: ignore[attr-defined]
            )
            for landmark in landmarks
        ]
    if not points:
        return FaceBox(0, 0, 0, 0)
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return clamp_box(min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys), width, height)


def build_box_ellipse_mask(
    shape: tuple[int, ...],
    box: FaceBox,
    diameter_scale: float = 2.2,
) -> np.ndarray:
    """Build an ellipse mask centred on ``box``.

    The detector box is biased toward the visible cheek in profile views, so
    the fallback is deliberately larger than the box (2.2x by default).
    """
    height, width = int(shape[0]), int(shape[1])
    mask = np.zeros((height, width), dtype=np.uint8)
    if box.width <= 0 or box.height <= 0:
        return mask
    scale = max(1.0, float(diameter_scale))
    axes = (
        max(1, int(round(box.width * scale / 2.0))),
        max(1, int(round(box.height * scale / 2.0))),
    )
    center = (int(round(box.center[0])), int(round(box.center[1])))
    cv2.ellipse(mask, center, axes, 0, 0, 360, 255, -1, lineType=cv2.LINE_AA)
    return mask


def intersect_with_region(mask: np.ndarray, region: FaceBox) -> np.ndarray:
    """Zero out every pixel of ``mask`` outside ``region``."""
    result = np.zeros_like(mask)
    if region.width <= 0 or region.height <= 0:
        return result
    result[
        region.y : region.y + region.height,
        region.x : region.x + region.width,
    ] = mask[
        region.y : region.y + region.height,
        region.x : region.x + region.width,
    ]
    return result


def dilate_mask(mask: np.ndarray, kernel_size: int = 5) -> np.ndarray:
    """Dilate a uint8 mask with an elliptical kernel."""
    size = max(1, int(kernel_size))
    if size % 2 == 0:
        size += 1
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))
    return cv2.dilate(mask, kernel, iterations=1)


def composite_white(image: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Return a copy of image with white pixels wherever mask is set."""
    result = image.copy()
    result[mask > 0] = (255, 255, 255)
    return result


def landmarks_68_from_mediapipe(
    landmarks: Sequence[object],
    width: int,
    height: int,
) -> list[tuple[int, int]] | None:
    """Map MediaPipe FaceMesh landmarks to face-api.js style 68 points.

    Returns None when the landmark set is too short to build all 68 points.
    Multiple MediaPipe indices in one row are averaged (midpoint), matching
    the common iBUG-68 correspondence.
    """
    if width <= 0 or height <= 0:
        return None

    points: list[tuple[int, int]] = []
    count = len(landmarks)
    for indices in MEDIAPIPE_TO_68:
        if any(index >= count for index in indices):
            return None
        x = sum(float(landmarks[index].x) for index in indices) / len(indices)  # type: ignore[attr-defined]
        y = sum(float(landmarks[index].y) for index in indices) / len(indices)  # type: ignore[attr-defined]
        points.append((int(round(x * width)), int(round(y * height))))
    return points


def draw_face_wireframe(
    image: np.ndarray,
    landmarks: Sequence[object],
    line_width: int = WIREFRAME_LINE_WIDTH,
    point_radius: int = WIREFRAME_POINT_RADIUS,
) -> bool:
    """Draw face-api.js style landmarks on ``image`` in place.

    The wireframe is intentionally not clipped to the white mask so that
    eyebrows and the jaw outline remain visible.  Returns False when the
    landmark set cannot be mapped to 68 points.
    """
    height, width = image.shape[:2]
    points = landmarks_68_from_mediapipe(landmarks, width, height)
    if points is None:
        return False

    thickness = max(1, int(line_width))
    radius = max(0, int(point_radius))

    for start, end, closed in WIREFRAME_GROUPS:
        contour = points[start:end]
        if len(contour) < 2:
            continue
        cv2.polylines(
            image,
            [np.asarray(contour, dtype=np.int32)],
            isClosed=closed,
            color=WIREFRAME_LINE_COLOR,
            thickness=thickness,
            lineType=cv2.LINE_AA,
        )

    if radius > 0:
        for x, y in points:
            cv2.circle(
                image,
                (x, y),
                radius,
                WIREFRAME_POINT_COLOR,
                thickness=-1,
                lineType=cv2.LINE_AA,
            )
    return True


def draw_face_wireframes(
    image: np.ndarray,
    faces: Sequence[Sequence[object]],
    line_width: int = WIREFRAME_LINE_WIDTH,
    point_radius: int = WIREFRAME_POINT_RADIUS,
) -> int:
    """Draw wireframes for all faces.  Returns the number of drawn faces."""
    drawn = 0
    for landmarks in faces:
        if draw_face_wireframe(image, landmarks, line_width, point_radius):
            drawn += 1
    return drawn
