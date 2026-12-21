"""Face-box helpers for tiled detection and mask coverage.

The sidecar runs a short-range BlazeFace detector on the full frame first and
falls back to overlapping tiles when the face is too small for a single pass.
These helpers keep that geometry independent from the MediaPipe models so it
can be unit-tested without model files.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable, Sequence

import numpy as np


@dataclass(frozen=True)
class FaceBox:
    """Axis-aligned face box in pixels."""

    x: int
    y: int
    width: int
    height: int
    score: float = 1.0

    @property
    def area(self) -> int:
        return max(0, self.width) * max(0, self.height)

    @property
    def center(self) -> tuple[float, float]:
        return (self.x + self.width / 2.0, self.y + self.height / 2.0)


def clamp_box(
    x: int,
    y: int,
    width: int,
    height: int,
    image_width: int,
    image_height: int,
    score: float = 1.0,
) -> FaceBox:
    """Clamp a box to the image and drop non-positive dimensions."""
    left = max(0, min(image_width, int(round(x))))
    top = max(0, min(image_height, int(round(y))))
    right = max(left, min(image_width, int(round(x + width))))
    bottom = max(top, min(image_height, int(round(y + height))))
    return FaceBox(left, top, right - left, bottom - top, float(score))


def make_tiles(
    width: int,
    height: int,
    tile_size: int = 240,
    step_factor: float = 0.75,
) -> list[tuple[int, int, int, int]]:
    """Return overlapping tiles, modelled on the Swift detection plan."""
    if width <= 0 or height <= 0:
        return []
    tile_width = min(max(1, int(tile_size)), width)
    tile_height = min(max(1, int(tile_size)), height)
    step = min(1.0, max(0.1, float(step_factor)))

    columns = max(
        1,
        int(math.ceil(max(0, width - tile_width) / (tile_width * step))) + 1,
    )
    rows = max(
        1,
        int(math.ceil(max(0, height - tile_height) / (tile_height * step))) + 1,
    )
    step_x = (width - tile_width) / (columns - 1) if columns > 1 else 0.0
    step_y = (height - tile_height) / (rows - 1) if rows > 1 else 0.0

    return [
        (
            int(round(column * step_x)),
            int(round(row * step_y)),
            tile_width,
            tile_height,
        )
        for row in range(rows)
        for column in range(columns)
    ]


def iou(a: FaceBox, b: FaceBox) -> float:
    """Intersection over union for two boxes."""
    x1 = max(a.x, b.x)
    y1 = max(a.y, b.y)
    x2 = min(a.x + a.width, b.x + b.width)
    y2 = min(a.y + a.height, b.y + b.height)
    if x2 <= x1 or y2 <= y1:
        return 0.0
    intersection = (x2 - x1) * (y2 - y1)
    union = a.area + b.area - intersection
    return intersection / union if union > 0 else 0.0


def dedupe_boxes(
    boxes: Iterable[FaceBox],
    iou_threshold: float = 0.3,
) -> list[FaceBox]:
    """Drop overlapping duplicates, keeping the highest-scoring box."""
    result: list[FaceBox] = []
    for box in sorted(
        (box for box in boxes if box.area > 0),
        key=lambda box: (box.score, box.area),
        reverse=True,
    ):
        if any(iou(box, kept) > iou_threshold for kept in result):
            continue
        result.append(box)
    return result


def center_distance_ratio(a: FaceBox, b: FaceBox) -> float:
    """Centre distance normalised by the smaller box size."""
    dx = abs(a.center[0] - b.center[0]) / max(1.0, min(a.width, b.width))
    dy = abs(a.center[1] - b.center[1]) / max(1.0, min(a.height, b.height))
    return max(dx, dy)


def match_landmark_indices(
    boxes: Sequence[FaceBox],
    landmark_boxes: Sequence[FaceBox],
    max_ratio: float = 0.6,
) -> list[int | None]:
    """Greedily match detector boxes to FaceMesh landmark boxes.

    A profile face can have a low IoU because the detector box is biased toward
    the visible cheek, so matching uses centre distance instead of IoU.
    """
    matches: list[int | None] = []
    used: set[int] = set()
    for box in boxes:
        best_index: int | None = None
        best_ratio = float("inf")
        for index, landmark_box in enumerate(landmark_boxes):
            if index in used:
                continue
            ratio = center_distance_ratio(box, landmark_box)
            if ratio < best_ratio:
                best_ratio = ratio
                best_index = index
        if best_index is not None and best_ratio <= max_ratio:
            matches.append(best_index)
            used.add(best_index)
        else:
            matches.append(None)
    return matches


def head_region(
    box: FaceBox,
    image_width: int,
    image_height: int,
    scale: float = 2.5,
    min_size: int = 160,
) -> FaceBox:
    """Return a generous head region around a (possibly biased) face box."""
    width = max(int(round(box.width * max(1.0, float(scale)))), int(min_size))
    height = max(int(round(box.height * max(1.0, float(scale)))), int(min_size))
    x = int(round(box.center[0] - width / 2.0))
    y = int(round(box.center[1] - height / 2.0))
    return clamp_box(x, y, width, height, image_width, image_height)


def central_box(box: FaceBox, inset_ratio: float = 0.2) -> FaceBox:
    """Return the central part of a box (the face features)."""
    ratio = min(0.45, max(0.0, float(inset_ratio)))
    inset_x = int(round(box.width * ratio))
    inset_y = int(round(box.height * ratio))
    return FaceBox(
        box.x + inset_x,
        box.y + inset_y,
        max(1, box.width - 2 * inset_x),
        max(1, box.height - 2 * inset_y),
        box.score,
    )


def mask_coverage(mask: np.ndarray, box: FaceBox) -> float:
    """Fraction of ``box`` covered by non-zero pixels in ``mask``."""
    if box.area <= 0:
        return 0.0
    region = mask[
        box.y : box.y + box.height,
        box.x : box.x + box.width,
    ]
    if region.size == 0:
        return 0.0
    return float(np.count_nonzero(region)) / float(region.size)
