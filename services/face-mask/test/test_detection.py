from __future__ import annotations

import unittest

import numpy as np

from app.detection import (
    FaceBox,
    central_box,
    center_distance_ratio,
    clamp_box,
    dedupe_boxes,
    head_region,
    iou,
    make_tiles,
    mask_coverage,
    match_landmark_indices,
)


class TileTest(unittest.TestCase):
    def test_make_tiles_covers_640x360(self) -> None:
        tiles = make_tiles(640, 360, 240, 0.75)

        self.assertEqual(len(tiles), 8)
        for x, y, width, height in tiles:
            self.assertGreaterEqual(x, 0)
            self.assertGreaterEqual(y, 0)
            self.assertLessEqual(x + width, 640)
            self.assertLessEqual(y + height, 360)

        # A small face near the lower centre must be inside at least one tile.
        face = (295, 255, 80, 80)
        self.assertTrue(
            any(
                x <= face[0]
                and y <= face[1]
                and face[0] + face[2] <= x + width
                and face[1] + face[3] <= y + height
                for x, y, width, height in tiles
            )
        )

    def test_make_tiles_small_image_is_single_tile(self) -> None:
        self.assertEqual(make_tiles(200, 100, 240, 0.75), [(0, 0, 200, 100)])

    def test_make_tiles_rejects_empty_image(self) -> None:
        self.assertEqual(make_tiles(0, 100), [])
        self.assertEqual(make_tiles(100, 0), [])


class BoxTest(unittest.TestCase):
    def test_clamp_box(self) -> None:
        self.assertEqual(clamp_box(-10, -5, 50, 60, 100, 100), FaceBox(0, 0, 40, 55))
        self.assertEqual(clamp_box(90, 90, 50, 50, 100, 100), FaceBox(90, 90, 10, 10))
        self.assertEqual(clamp_box(80, 80, 0, 0, 100, 100), FaceBox(80, 80, 0, 0))

    def test_iou(self) -> None:
        self.assertAlmostEqual(iou(FaceBox(0, 0, 10, 10), FaceBox(0, 0, 10, 10)), 1.0)
        self.assertAlmostEqual(iou(FaceBox(0, 0, 10, 10), FaceBox(20, 20, 10, 10)), 0.0)
        self.assertAlmostEqual(
            iou(FaceBox(0, 0, 10, 10), FaceBox(5, 0, 10, 10)),
            50.0 / 150.0,
        )

    def test_dedupe_keeps_best_score(self) -> None:
        boxes = [
            FaceBox(0, 0, 10, 10, 0.5),
            FaceBox(1, 1, 10, 10, 0.9),
            FaceBox(50, 50, 10, 10, 0.8),
        ]
        result = dedupe_boxes(boxes)

        self.assertEqual(len(result), 2)
        self.assertEqual(result[0].score, 0.9)
        self.assertEqual(result[1].score, 0.8)

    def test_center_distance_ratio_and_matching(self) -> None:
        box = FaceBox(100, 100, 100, 100)
        near = FaceBox(110, 105, 90, 90)
        far = FaceBox(300, 300, 90, 90)

        self.assertLess(center_distance_ratio(box, near), 0.2)
        self.assertEqual(match_landmark_indices([box], [near]), [0])
        self.assertEqual(match_landmark_indices([box], [far]), [None])

        matches = match_landmark_indices(
            [box, FaceBox(300, 300, 100, 100)],
            [near, far],
        )
        self.assertEqual(matches, [0, 1])

    def test_head_region_uses_minimum_size_and_clamps(self) -> None:
        region = head_region(FaceBox(300, 150, 78, 78), 640, 360, 2.5, 160)

        self.assertGreaterEqual(region.width, 160)
        self.assertGreaterEqual(region.height, 160)
        self.assertLessEqual(abs(region.center[0] - 339.0), 1.0)
        self.assertLessEqual(abs(region.center[1] - 189.0), 1.0)

        clipped = head_region(FaceBox(10, 10, 78, 78), 640, 360, 2.5, 160)
        self.assertGreaterEqual(clipped.x, 0)
        self.assertGreaterEqual(clipped.y, 0)

    def test_central_box(self) -> None:
        central = central_box(FaceBox(10, 20, 100, 80), 0.2)

        self.assertEqual(
            (central.x, central.y, central.width, central.height),
            (30, 36, 60, 48),
        )

    def test_mask_coverage(self) -> None:
        mask = np.zeros((100, 100), dtype=np.uint8)
        mask[25:75, 25:75] = 255

        self.assertAlmostEqual(mask_coverage(mask, FaceBox(25, 25, 50, 50)), 1.0)
        self.assertAlmostEqual(mask_coverage(mask, FaceBox(0, 25, 100, 50)), 0.5)
        self.assertEqual(mask_coverage(mask, FaceBox(0, 0, 0, 0)), 0.0)


if __name__ == "__main__":
    unittest.main()
