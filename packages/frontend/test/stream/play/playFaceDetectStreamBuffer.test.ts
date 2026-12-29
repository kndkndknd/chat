import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { streamPlayMock } = vi.hoisted(() => ({
  streamPlayMock: vi.fn(),
}));

vi.mock("../../../src/stream/play/streamPlay", () => ({
  streamPlay: streamPlayMock,
}));

import { playFaceDetectStreamBuffer } from "../../../src/stream/play/playFaceDetectStreamBuffer";
import { faceDetectStreamBuffers } from "../../../src/state";

const buffer = (source: string) => ({
  source,
  audio: new Float32Array([0.1]),
  video: `${source}-video`,
  sampleRate: 44100,
  glitch: false,
  bufferSize: 1,
});

describe("playFaceDetectStreamBuffer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(faceDetectStreamBuffers)) {
      delete faceDetectStreamBuffers[key];
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const key of Object.keys(faceDetectStreamBuffers)) {
      delete faceDetectStreamBuffers[key];
    }
  });

  it("保存バッファが無い場合は何もしない", () => {
    playFaceDetectStreamBuffer();

    expect(streamPlayMock).not.toHaveBeenCalled();
  });

  it("指定された source の保存バッファを再生する", () => {
    faceDetectStreamBuffers.PLAYBACK = buffer("PLAYBACK");
    faceDetectStreamBuffers.TIMELAPSE = buffer("TIMELAPSE");
    vi.spyOn(Math, "random").mockReturnValue(0);

    playFaceDetectStreamBuffer("TIMELAPSE");

    expect(streamPlayMock).toHaveBeenCalledTimes(1);
    expect(streamPlayMock).toHaveBeenCalledWith(
      "STREAM",
      faceDetectStreamBuffers.TIMELAPSE,
    );
  });

  it("指定された source の保存バッファが無い場合は何もしない", () => {
    faceDetectStreamBuffers.PLAYBACK = buffer("PLAYBACK");

    playFaceDetectStreamBuffer("TIMELAPSE");

    expect(streamPlayMock).not.toHaveBeenCalled();
  });

  it("source 未指定時は保存済みバッファから Math.random に応じた1件を選んで再生する", () => {
    faceDetectStreamBuffers.PLAYBACK = buffer("PLAYBACK");
    faceDetectStreamBuffers.TIMELAPSE = buffer("TIMELAPSE");
    vi.spyOn(Math, "random").mockReturnValue(0);

    playFaceDetectStreamBuffer();

    expect(streamPlayMock).toHaveBeenCalledTimes(1);
    expect(streamPlayMock).toHaveBeenCalledWith(
      "STREAM",
      faceDetectStreamBuffers.PLAYBACK,
    );
  });

  it("Math.random が後半なら後ろのバッファを再生する", () => {
    faceDetectStreamBuffers.PLAYBACK = buffer("PLAYBACK");
    faceDetectStreamBuffers.EMPTY = buffer("EMPTY");
    vi.spyOn(Math, "random").mockReturnValue(0.99);

    playFaceDetectStreamBuffer();

    expect(streamPlayMock).toHaveBeenCalledWith(
      "STREAM",
      faceDetectStreamBuffers.EMPTY,
    );
  });
});
