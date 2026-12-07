import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  let resolveLoad!: () => void;
  const loadPromise = new Promise<void>((resolve) => {
    resolveLoad = resolve;
  });
  return {
    detectAllFaces: vi.fn(),
    emit: vi.fn(),
    loadPromise,
    resolveLoad,
  };
});

vi.mock("face-api.js", () => ({
  nets: {
    tinyFaceDetector: { loadFromUri: () => mocks.loadPromise },
    faceLandmark68TinyNet: { loadFromUri: () => mocks.loadPromise },
    faceExpressionNet: { loadFromUri: () => mocks.loadPromise },
  },
  detectAllFaces: mocks.detectAllFaces,
  matchDimensions: vi.fn(),
  resizeResults: vi.fn((detections: unknown) => detections),
  draw: { drawFaceLandmarks: vi.fn() },
  TinyFaceDetectorOptions: class {},
}));

vi.mock("../../src/canvasEvent/canvasElement", () => ({
  canvasElement: {
    video: { readyState: 2, videoWidth: 640, videoHeight: 360 },
    ctx: {},
    cnvs: {},
  },
}));

vi.mock("../../src/state", () => ({
  socketState: { socket: { emit: mocks.emit } },
}));

import { initFaceDetection, stopFaceDetection } from "../../src/faceApi";

describe("faceApi init/stop", () => {
  beforeEach(() => {
    mocks.detectAllFaces.mockReset();
    mocks.emit.mockClear();
    mocks.detectAllFaces.mockImplementation(() => ({
      withFaceLandmarks: () => ({
        withFaceExpressions: async () => [],
      }),
    }));
  });

  afterEach(() => {
    stopFaceDetection();
  });

  it("モデルロード中に stop されたらロード完了後も検出を開始しない", async () => {
    const init = initFaceDetection();
    stopFaceDetection();
    mocks.resolveLoad();

    await init;

    expect(mocks.detectAllFaces).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
  });
});
