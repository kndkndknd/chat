import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  detectAllFaces: vi.fn(),
  matchDimensions: vi.fn(),
  resizeResults: vi.fn((detections: unknown) => detections),
  drawFaceLandmarks: vi.fn(),
  emit: vi.fn(),
}));

vi.mock("face-api.js", () => ({
  nets: {
    tinyFaceDetector: { loadFromUri: vi.fn().mockResolvedValue(undefined) },
    faceLandmark68TinyNet: { loadFromUri: vi.fn().mockResolvedValue(undefined) },
    faceExpressionNet: { loadFromUri: vi.fn().mockResolvedValue(undefined) },
  },
  detectAllFaces: mocks.detectAllFaces,
  matchDimensions: mocks.matchDimensions,
  resizeResults: mocks.resizeResults,
  draw: { drawFaceLandmarks: mocks.drawFaceLandmarks },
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

const context = {
  clearRect: vi.fn(),
  fillRect: vi.fn(),
  drawImage: vi.fn(),
};

const canvas = {
  id: "",
  width: 0,
  height: 0,
  style: { cssText: "" },
  getContext: vi.fn(() => context),
};

const wrapper = { appendChild: vi.fn() };
let errorSpy: ReturnType<typeof vi.spyOn>;

describe("faceApi detectLoop", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.detectAllFaces.mockReset();
    mocks.matchDimensions.mockClear();
    mocks.resizeResults.mockClear();
    mocks.drawFaceLandmarks.mockClear();
    mocks.emit.mockClear();

    (globalThis as any).window.innerWidth = 1280;
    (globalThis as any).window.innerHeight = 720;
    (globalThis as any).document = {
      createElement: vi.fn(() => canvas),
      getElementById: vi.fn(() => wrapper),
      body: { appendChild: vi.fn() },
    };
  });

  afterEach(() => {
    stopFaceDetection();
    vi.runOnlyPendingTimers();
    errorSpy.mockRestore();
    vi.useRealTimers();
  });

  it("推論が1回失敗しても次の周期で検出を続ける", async () => {
    // 1回目だけ推論が失敗し、2回目以降は顔なしで成功する。
    mocks.detectAllFaces.mockImplementationOnce(() => ({
      withFaceLandmarks: () => ({
        withFaceExpressions: async () => {
          throw new Error("inference failed");
        },
      }),
    }));
    mocks.detectAllFaces.mockImplementation(() => ({
      withFaceLandmarks: () => ({
        withFaceExpressions: async () => [],
      }),
    }));

    await initFaceDetection();
    // detectLoop 側の catch/finally をマイクロタスクで進める。
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.detectAllFaces).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalled();

    // 修正前はここで次周期のタイマーが張られず、2回目が実行されない。
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.detectAllFaces).toHaveBeenCalledTimes(2);
  });
});
