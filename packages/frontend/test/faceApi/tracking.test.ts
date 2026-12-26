import { describe, expect, test } from "vitest";
import {
  EMIT_INTERVAL_MS,
  TRACK_LOST_MS,
  createFaceTrackingState,
  iou,
  takeFaceDetectPayload,
  updateFaceTracks,
  type DetectedFace,
} from "../../src/faceApi/tracking";

const face = (
  x: number,
  y = 10,
  size = 100,
  expression = "neutral",
): DetectedFace => ({
  box: { x, y, width: size, height: size },
  expression,
  score: 0.9,
});

describe("face tracking", () => {
  test("IoUを計算する", () => {
    expect(
      iou(
        { x: 0, y: 0, width: 100, height: 100 },
        { x: 0, y: 0, width: 100, height: 100 },
      ),
    ).toBe(1);
    expect(
      iou(
        { x: 0, y: 0, width: 100, height: 100 },
        { x: 100, y: 0, width: 100, height: 100 },
      ),
    ).toBe(0);
  });

  test("200ms継続した顔を確定する", () => {
    let state = createFaceTrackingState();

    state = updateFaceTracks(state, [face(10)], 1000);
    expect(state.tracks).toHaveLength(1);
    expect(state.tracks[0].confirmed).toBe(false);

    state = updateFaceTracks(state, [face(10)], 1200);
    expect(state.tracks[0].confirmed).toBe(true);
    expect(state.tracks[0].trackId).toBe(1);
  });

  test("同じ顔は同じトラックとして扱う", () => {
    let state = createFaceTrackingState();

    state = updateFaceTracks(state, [face(10)], 1000);
    state = updateFaceTracks(state, [face(12)], 1200);

    expect(state.tracks).toHaveLength(1);
    expect(state.tracks[0].trackId).toBe(1);
    expect(state.tracks[0].box.x).toBe(12);
  });

  test("複数顔を1つのペイロードにまとめる", () => {
    let state = createFaceTrackingState();
    state = updateFaceTracks(state, [face(10, 10, 80), face(300, 20, 120)], 1000);
    state = updateFaceTracks(state, [face(10, 10, 80), face(300, 20, 120)], 1200);

    const taken = takeFaceDetectPayload(state, 2000);
    expect(taken.payload?.faces).toHaveLength(2);
    expect(taken.payload?.width).toBe(120);
    expect(taken.payload?.faces[0].trackId).toBe(1);
    expect(taken.payload?.expression).toBe("neutral");
    expect(taken.state.tracks.every((track) => track.emitted)).toBe(true);
  });

  test("1トラックにつき1回だけ通知する", () => {
    let state = createFaceTrackingState();
    state = updateFaceTracks(state, [face(10)], 1000);
    state = updateFaceTracks(state, [face(10)], 1200);

    const first = takeFaceDetectPayload(state, 2000);
    expect(first.payload).not.toBeNull();
    state = first.state;

    const second = takeFaceDetectPayload(state, 2000 + EMIT_INTERVAL_MS + 1);
    expect(second.payload).toBeNull();
  });

  test("同じ顔でも代表顔の表情が変わると再通知する", () => {
    let state = createFaceTrackingState();
    state = updateFaceTracks(state, [face(10)], 1000);
    state = updateFaceTracks(state, [face(10)], 1200);
    const first = takeFaceDetectPayload(state, 2000);
    expect(first.payload?.expression).toBe("neutral");
    state = first.state;

    state = updateFaceTracks(state, [face(10, 10, 100, "happy")], 2100);
    state = updateFaceTracks(state, [face(10, 10, 100, "happy")], 2300);
    const second = takeFaceDetectPayload(state, 2000 + EMIT_INTERVAL_MS + 1);
    expect(second.payload?.expression).toBe("happy");
    expect(second.payload?.faces[0].trackId).toBe(1);
  });

  test("通知間隔内の表情変化は最新の表情だけを次回通知する", () => {
    let state = createFaceTrackingState();
    state = updateFaceTracks(state, [face(10)], 1000);
    state = updateFaceTracks(state, [face(10)], 1200);
    const first = takeFaceDetectPayload(state, 2000);
    state = first.state;

    state = updateFaceTracks(state, [face(10, 10, 100, "happy")], 2100);
    const early = takeFaceDetectPayload(state, 2500);
    expect(early.payload).toBeNull();
    state = early.state;

    state = updateFaceTracks(state, [face(10, 10, 100, "sad")], 2600);
    const later = takeFaceDetectPayload(state, 2000 + EMIT_INTERVAL_MS + 1);
    expect(later.payload?.expression).toBe("sad");
  });

  test("代表顔以外の表情変化だけでは再通知しない", () => {
    let state = createFaceTrackingState();
    const small = face(10, 10, 80, "neutral");
    const large = face(300, 20, 120, "neutral");
    state = updateFaceTracks(state, [small, large], 1000);
    state = updateFaceTracks(state, [small, large], 1200);
    const first = takeFaceDetectPayload(state, 2000);
    expect(first.payload?.faces[0].expression).toBe("neutral");
    state = first.state;

    const smallChanged = face(10, 10, 80, "happy");
    state = updateFaceTracks(state, [smallChanged, large], 2100);
    state = updateFaceTracks(state, [smallChanged, large], 2300);
    const unchanged = takeFaceDetectPayload(state, 2000 + EMIT_INTERVAL_MS + 1);
    expect(unchanged.payload).toBeNull();
    state = unchanged.state;

    const largeChanged = face(300, 20, 120, "sad");
    state = updateFaceTracks(state, [smallChanged, largeChanged], 3100);
    state = updateFaceTracks(state, [smallChanged, largeChanged], 3300);
    const changed = takeFaceDetectPayload(state, 3100 + EMIT_INTERVAL_MS);
    expect(changed.payload?.expression).toBe("sad");
    expect(changed.payload?.faces[0].trackId).toBe(first.payload?.faces[0].trackId);
  });

  test("通知間隔内は送らない", () => {
    let state = createFaceTrackingState();
    state = updateFaceTracks(state, [face(10)], 1000);
    state = updateFaceTracks(state, [face(10)], 1200);
    const first = takeFaceDetectPayload(state, 2000);
    state = first.state;

    state = updateFaceTracks(state, [face(20), face(300)], 2100);
    state = updateFaceTracks(state, [face(20), face(300)], 2300);
    const early = takeFaceDetectPayload(state, 2500);
    expect(early.payload).toBeNull();

    const later = takeFaceDetectPayload(state, 3000);
    expect(later.payload?.faces).toHaveLength(2);
  });

  test("消失後に再登場した顔は再検知する", () => {
    let state = createFaceTrackingState();
    state = updateFaceTracks(state, [face(10)], 1000);
    state = updateFaceTracks(state, [face(10)], 1200);
    const first = takeFaceDetectPayload(state, 2000);
    state = first.state;

    state = updateFaceTracks(state, [], 2000 + TRACK_LOST_MS + 1);
    expect(state.tracks).toHaveLength(0);

    state = updateFaceTracks(state, [face(10)], 3000);
    expect(state.tracks[0].trackId).toBe(2);
    state = updateFaceTracks(state, [face(10)], 3200);
    const second = takeFaceDetectPayload(state, 4000);
    expect(second.payload?.faces[0].trackId).toBe(2);
  });

  test("最大8顔に制限する", () => {
    let state = createFaceTrackingState();
    const faces = Array.from({ length: 10 }, (_, i) => face(i * 120));
    state = updateFaceTracks(state, faces, 1000);
    state = updateFaceTracks(state, faces, 1200);

    expect(state.tracks).toHaveLength(8);
    const taken = takeFaceDetectPayload(state, 2000);
    expect(taken.payload?.faces).toHaveLength(8);
  });
});
