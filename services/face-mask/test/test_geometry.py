from __future__ import annotations

import unittest
from dataclasses import dataclass

import numpy as np

from app.geometry import (
    MEDIAPIPE_TO_68,
    draw_face_wireframe,
    draw_face_wireframes,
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
