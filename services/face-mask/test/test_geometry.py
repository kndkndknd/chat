from __future__ import annotations

import unittest
from dataclasses import dataclass

import numpy as np

from app.detection import FaceBox, mask_coverage
from app.geometry import (
    MEDIAPIPE_TO_68,
    build_box_ellipse_mask,
    dilate_mask,
    draw_face_wireframe,
    draw_face_wireframes,
    intersect_with_region,
    landmark_bbox,
    landmarks_68_from_mediapipe,
)


@dataclass
class FakeLandmark:
    x: float
    y: float


def make_landmarks(count: int = 468) -> list[FakeLandmark]:
    """Build a deterministic, face-like set of normalized landmarks."""
    landmarks: list[FakeLandmark] = []
    for i in range(count):
        x = 0.25 + (i % 17) / 17.0 * 0.5
        y = 0.25 + ((i // 17) % 17) / 17.0 * 0.5
        landmarks.append(FakeLandmark(x, y))
    return landmarks


class Landmarks68Test(unittest.TestCase):
    def test_mapping_has_68_points_and_uses_face_mesh_indices(self) -> None:
        self.assertEqual(len(MEDIAPIPE_TO_68), 68)
        for indices in MEDIAPIPE_TO_68:
            self.assertGreaterEqual(len(indices), 1)
            for index in indices:
                self.assertLess(index, 468)

    def test_multiple_indices_are_averaged(self) -> None:
        landmarks = [FakeLandmark(0.0, 0.0) for _ in range(468)]
        landmarks[132] = FakeLandmark(0.2, 0.4)
        landmarks[58] = FakeLandmark(0.4, 0.6)

        points = landmarks_68_from_mediapipe(landmarks, 100, 100)

        self.assertIsNotNone(points)
        assert points is not None
        self.assertEqual(points[3], (30, 50))

    def test_short_landmarks_are_rejected(self) -> None:
        points = landmarks_68_from_mediapipe(make_landmarks(100), 640, 360)
        self.assertIsNone(points)


class LandmarkBoxTest(unittest.TestCase):
    def test_uses_face_oval_indices(self) -> None:
        landmarks = [FakeLandmark(0.5, 0.5) for _ in range(478)]
        landmarks[10] = FakeLandmark(0.2, 0.3)
        landmarks[152] = FakeLandmark(0.8, 0.9)

        box = landmark_bbox(landmarks, 100, 100)

        self.assertEqual((box.x, box.y, box.width, box.height), (20, 30, 60, 60))

    def test_short_landmarks_use_all_points(self) -> None:
        landmarks = [
            FakeLandmark(0.1, 0.2),
            FakeLandmark(0.5, 0.6),
            FakeLandmark(0.9, 1.0),
        ]

        box = landmark_bbox(landmarks, 100, 200)

        self.assertEqual((box.x, box.y, box.width, box.height), (10, 40, 80, 160))


class BoxMaskTest(unittest.TestCase):
    def test_ellipse_covers_box_and_leaves_corners(self) -> None:
        mask = build_box_ellipse_mask(
            (100, 100, 3),
            FaceBox(25, 25, 50, 50),
            diameter_scale=2.2,
        )

        self.assertGreater(int(mask[50, 50]), 0)
        self.assertEqual(int(mask[0, 0]), 0)
        self.assertAlmostEqual(mask_coverage(mask, FaceBox(25, 25, 50, 50)), 1.0)

    def test_intersect_with_region(self) -> None:
        mask = np.full((100, 100), 255, dtype=np.uint8)

        result = intersect_with_region(mask, FaceBox(10, 20, 30, 40))

        self.assertEqual(int(np.count_nonzero(result)), 30 * 40)
        self.assertEqual(int(result[0, 0]), 0)
        self.assertEqual(int(result[20, 10]), 255)

    def test_dilate_mask_grows(self) -> None:
        mask = np.zeros((100, 100), dtype=np.uint8)
        mask[50, 50] = 255

        result = dilate_mask(mask, 5)

        self.assertGreater(int(np.count_nonzero(result)), 1)
        self.assertEqual(int(result[50, 50]), 255)


class DrawWireframeTest(unittest.TestCase):
    def test_draws_lines_and_points(self) -> None:
        image = np.zeros((200, 200, 3), dtype=np.uint8)

        self.assertTrue(draw_face_wireframe(image, make_landmarks()))

        self.assertGreater(int(image.max()), 0)
        # face-api.js 既定色 (BGR): 線はシアン、点はマゼンタ。
        self.assertTrue(np.any(np.all(image == (255, 255, 0), axis=-1)))
        self.assertTrue(np.any(np.all(image == (255, 0, 255), axis=-1)))

    def test_draws_every_face(self) -> None:
        image = np.zeros((200, 200, 3), dtype=np.uint8)
        faces = [make_landmarks(), make_landmarks(), make_landmarks()]

        self.assertEqual(draw_face_wireframes(image, faces), 3)

    def test_short_landmarks_leave_image_unchanged(self) -> None:
        image = np.zeros((200, 200, 3), dtype=np.uint8)

        self.assertFalse(draw_face_wireframe(image, make_landmarks(10)))
        self.assertEqual(int(image.max()), 0)


if __name__ == "__main__":
    unittest.main()
