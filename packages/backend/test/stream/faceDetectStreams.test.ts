import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamList: ["PLAYBACK", "TIMELAPSE", "EMPTY", "UPLOADED", "X_MASKED"],
  getRandom: vi.fn(),
  emptyBuff: new ArrayBuffer(8),
  faceDetectStreamBufferEmit: vi.fn(),
}));

vi.mock("../../src/data", () => ({
  streamList: mocks.streamList,
  streamsRedis: { getRandom: mocks.getRandom },
}));
vi.mock("../../src/state", () => ({
  glitchState: { glitch: { PLAYBACK: true, UPLOADED: false } },
  sampleRateState: { sampleRate: { PLAYBACK: 22050, UPLOADED: 48000 } },
  streamState: {
    basisBufferSize: 4,
    filter: {
      PLAYBACK: { flag: true, type: "lowpass", frequency: 1000, Q: 1, gain: 1 },
    },
  },
}));
vi.mock("../../src/socket/ioEmit", () => ({
  faceDetectStreamBufferEmit: mocks.faceDetectStreamBufferEmit,
}));
vi.mock("../../src/stream/genEmptyBuff", () => ({
  genEmptyBuff: () => mocks.emptyBuff,
}));

import {
  broadcastFaceDetectStreams,
  getFaceDetectStreamSources,
  toFaceDetectStreamBuffer,
} from "../../src/stream/faceDetectStreams";

describe("faceDetectStreams", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("CHAT とマスク済みストリームを除いた対象ソースを返す", () => {
    expect(getFaceDetectStreamSources()).toEqual([
      "PLAYBACK",
      "TIMELAPSE",
      "EMPTY",
      "UPLOADED",
    ]);
  });

  it("保存済みバッファがあれば音声・映像と現在の再生設定を返す", async () => {
    const audio = new ArrayBuffer(16);
    mocks.getRandom.mockResolvedValue({
      source: "PLAYBACK",
      audio,
      video: "data:image/jpeg;base64,v",
      bufferSize: 4,
      duration: 0.2,
    });

    const buff = await toFaceDetectStreamBuffer("PLAYBACK");

    expect(buff).toEqual({
      source: "PLAYBACK",
      audio,
      video: "data:image/jpeg;base64,v",
      bufferSize: 4,
      duration: 0.2,
      sampleRate: 22050,
      glitch: true,
      filter: {
        flag: true,
        type: "lowpass",
        frequency: 1000,
        Q: 1,
        gain: 1,
      },
    });
  });

  it("EMPTY は保存内容に関係なく空バッファ音声を返す", async () => {
    mocks.getRandom.mockResolvedValue({
      source: "EMPTY",
      audio: new ArrayBuffer(16),
      video: "video",
      bufferSize: 4,
      duration: 0.1,
    });

    const buff = await toFaceDetectStreamBuffer("EMPTY");

    expect(buff.audio).toBe(mocks.emptyBuff);
    expect(buff.video).toBe("video");
    expect(buff.sampleRate).toBe(44100);
    expect(buff.glitch).toBe(false);
  });

  it("バッファが無いストリームは空バッファで補完する", async () => {
    mocks.getRandom.mockResolvedValue(null);

    const buff = await toFaceDetectStreamBuffer("UPLOADED");

    expect(buff.audio).toBe(mocks.emptyBuff);
    expect(buff.video).toBe("");
    expect(buff.bufferSize).toBe(4);
    expect(buff.duration).toBeCloseTo(4 / 44100);
    expect(buff.sampleRate).toBe(48000);
  });

  it("全対象ソースを1バッファずつ全端末向けに送信する", async () => {
    mocks.getRandom.mockImplementation(async (source: string) => ({
      source,
      audio: new ArrayBuffer(16),
      video: `${source}-video`,
      bufferSize: 4,
      duration: 0.1,
    }));

    await broadcastFaceDetectStreams();

    expect(mocks.faceDetectStreamBufferEmit).toHaveBeenCalledTimes(4);
    expect(
      mocks.faceDetectStreamBufferEmit.mock.calls.map(([buff]) => buff.source),
    ).toEqual(["PLAYBACK", "TIMELAPSE", "EMPTY", "UPLOADED"]);
  });
});
