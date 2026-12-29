import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { streamPlayMock } = vi.hoisted(() => ({
  streamPlayMock: vi.fn(),
}));

vi.mock("../../../src/stream/play/streamPlay", () => ({
  streamPlay: streamPlayMock,
}));

import { playFaceDetectBuffer } from "../../../src/stream/play/playFaceDetectBuffer";
import { contextState, faceDetectChatBuffer } from "../../../src/state";

describe("playFaceDetectBuffer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    faceDetectChatBuffer.audio = null;
    faceDetectChatBuffer.video = null;
    contextState.audioContext = { sampleRate: 48000 } as any;
  });

  afterEach(() => {
    faceDetectChatBuffer.audio = null;
    faceDetectChatBuffer.video = null;
    contextState.audioContext = null as any;
  });

  it("バッファが無い場合は何もしない", () => {
    playFaceDetectBuffer();

    expect(streamPlayMock).not.toHaveBeenCalled();
  });

  it("保持している音声と映像を1チャンクとして再生する", () => {
    const samples = new Float32Array([0.1, -0.2, 0.3]);
    faceDetectChatBuffer.audio = samples.buffer.slice(0);
    faceDetectChatBuffer.video = "data:image/png;base64,video";

    playFaceDetectBuffer();

    expect(streamPlayMock).toHaveBeenCalledTimes(1);
    const [type, chunk] = streamPlayMock.mock.calls[0];
    expect(type).toBe("CHAT");
    expect(chunk.sampleRate).toBe(48000);
    expect(chunk.glitch).toBe(false);
    expect(chunk.bufferSize).toBe(3);
    expect(chunk.video).toBe("data:image/png;base64,video");
    expect(chunk.source).toBe("CHAT");
    expect(Array.from(chunk.audio)).toEqual(Array.from(samples));
  });

  it("AudioContext が無い場合は 44100Hz として扱う", () => {
    contextState.audioContext = null as any;
    faceDetectChatBuffer.audio = new Float32Array([0.1]).buffer;

    playFaceDetectBuffer();

    expect(streamPlayMock).toHaveBeenCalledWith(
      "CHAT",
      expect.objectContaining({ sampleRate: 44100, bufferSize: 1 }),
    );
  });
});
