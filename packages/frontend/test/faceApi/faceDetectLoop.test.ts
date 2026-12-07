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

  const frontalFace = () => {
    const positions = Array.from({ length: 68 }, () => ({ x: 60, y: 60 }));
    positions[0] = { x: 10, y: 60 };
    positions[16] = { x: 110, y: 60 };
    positions[30] = { x: 60, y: 60 };
    return {
      detection: {
        box: { x: 10, y: 10, width: 100, height: 100 },
        score: 0.99,
      },
      landmarks: { positions },
      expressions: {
        asSortedArray: () => [{ expression: "neutral", probability: 1 }],
      },
    };
  };

  const mockDetections = (faces: unknown[]) => {
    mocks.detectAllFaces.mockImplementation(() => ({
      withFaceLandmarks: () => ({
        withFaceExpressions: async () => faces,
      }),
    }));
  };

  it("正面継続中は成功を定期送信し、顔を見失うと失敗を送る", async () => {
    mockDetections([frontalFace()]);

    await initFaceDetection();
    await vi.advanceTimersByTimeAsync(0);
    // まだ一度も顔を検出していないため、失敗通知は送らない。
    expect(mocks.emit).not.toHaveBeenCalled();

    // FRONTAL_CONFIRM_MS 経過後の周期で認識成立し、成功通知を送る。
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.emit).toHaveBeenLastCalledWith(
      "faceDetectFromClient",
      expect.objectContaining({
        detected: true,
        x: 10,
        width: 100,
        height: 100,
        expression: "neutral",
      }),
    );

    // 正面が続く限り、検出周期ごとに成功通知を送る。
    const successCount = mocks.emit.mock.calls.length;
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.emit.mock.calls.length).toBe(successCount + 1);
    expect(mocks.emit).toHaveBeenLastCalledWith(
      "faceDetectFromClient",
      expect.objectContaining({ detected: true }),
    );

    // 顔を見失うと失敗通知を送る。
    mockDetections([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.emit).toHaveBeenLastCalledWith("faceDetectFromClient", {
      detected: false,
    });
  });

  it("1回だけ顔を見失っても、戻った次の周期で成功として継続する", async () => {
    mockDetections([frontalFace()]);

    await initFaceDetection();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.emit).toHaveBeenLastCalledWith(
      "faceDetectFromClient",
      expect.objectContaining({ detected: true }),
    );

    // 1周期だけ顔を見失う。
    mockDetections([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.emit).toHaveBeenLastCalledWith("faceDetectFromClient", {
      detected: false,
    });

    // 次の周期で正面に戻れば、200msの再確認を待たずに成功通知を送る。
    mockDetections([frontalFace()]);
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.emit).toHaveBeenLastCalledWith(
      "faceDetectFromClient",
      expect.objectContaining({ detected: true }),
    );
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
