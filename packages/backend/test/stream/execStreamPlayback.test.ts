import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const {
  streamsRedisMock,
  streamEmitMock,
  stringEmitMock,
  resolveStreamTargetMock,
  state,
} = vi.hoisted(() => {
  const streamsRedisMock = {
    getLength: vi.fn(async () => 3),
    getPositionsByRecorderIndex: vi.fn(async () => [0, 2] as number[]),
    getPositionsByRecordIndex: vi.fn(async () => [1] as number[]),
    getRecorderCursor: vi.fn(async () => 0),
    setRecorderCursor: vi.fn(async () => undefined),
    getRecordCursor: vi.fn(async () => 0),
    setRecordCursor: vi.fn(async () => undefined),
    get: vi.fn(async (_name: string, pos: number) => ({
      source: "PLAYBACK",
      audio: new ArrayBuffer(4),
      video: `v${pos}`,
      bufferSize: 8192,
      duration: 8192 / 44100,
    })),
    getRandom: vi.fn(async () => ({
      source: "PLAYBACK",
      audio: new ArrayBuffer(4),
      video: "random",
      bufferSize: 8192,
      duration: 8192 / 44100,
    })),
    getIndex: vi.fn(async () => 0),
    setIndex: vi.fn(async () => undefined),
    incrementIndex: vi.fn(async () => 1),
    findClosestByTimestamp: vi.fn(async () => null),
    shift: vi.fn(async () => null),
  };

  const state = {
    currentState: { stream: {} as Record<string, boolean> },
    streamState: {
      basisBufferSize: 8192,
      random: { PLAYBACK: false } as Record<string, boolean>,
      filter: { PLAYBACK: { flag: false } },
      target: { PLAYBACK: ["target"] } as Record<string, string[]>,
      tile: false,
      floating: false,
    },
    glitchState: { glitch: {} as Record<string, boolean> },
    sampleRateState: {
      sampleRate: { PLAYBACK: 44100 } as Record<string, number>,
      randomrate: {} as Record<string, boolean>,
    },
    clientState: { client: {} },
    bpmState: {},
  };

  return {
    streamsRedisMock,
    streamEmitMock: vi.fn(),
    stringEmitMock: vi.fn(),
    resolveStreamTargetMock: vi.fn(() => "target"),
    state,
  };
});

vi.mock("../../src/data", () => ({ streamsRedis: streamsRedisMock }));
vi.mock("../../src/state", () => state);
vi.mock("../../src/socket/ioEmit", () => ({
  streamEmit: streamEmitMock,
  stringEmit: stringEmitMock,
}));
vi.mock("../../src/stream/resolveStreamTarget", () => ({
  resolveStreamTarget: resolveStreamTargetMock,
}));
vi.mock("../../src/stream/pickupStreamTarget", () => ({
  pickupPaStreamTarget: vi.fn(),
}));
vi.mock("../../src/stream/glitchStream", () => ({
  glitchStream: vi.fn(),
}));
vi.mock("../../src/stream/gridTimeoutVal", () => ({
  gridTimeoutVal: vi.fn(),
}));
vi.mock("../../src/clientSetting/tileLayout", () => ({
  tileMeta: vi.fn(() => ({})),
}));
vi.mock("../../src/stream/sampleRateRandomize", () => ({
  randomRateForStream: vi.fn(),
}));

import { execStream } from "../../src/stream/execStream";
import {
  clearPlaybackFilter,
  getPlaybackFilter,
  setPlaybackFilter,
} from "../../src/stream/playbackFilter";
import { setFaceMaskRunning } from "../../src/faceMask/state";
import { setProjectMode } from "../../src/project/projectMode";
import {
  isFaceDetectOwnedStream,
  ownFaceDetectStream,
  releaseAllFaceDetectOwnership,
} from "../../src/scenario/faceDetectOwnership";

describe("execStream の再生絞り込み", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    releaseAllFaceDetectOwnership();
    setFaceMaskRunning(false);
    setProjectMode(false);
    clearPlaybackFilter();
    state.sampleRateState.sampleRate.PLAYBACK = 44100;
    state.sampleRateState.randomrate = {};
    state.currentState.stream = {};
    state.streamState.random = { PLAYBACK: false };
    state.streamState.target = { PLAYBACK: ["target"] };
    streamsRedisMock.getLength.mockResolvedValue(3);
    streamsRedisMock.getPositionsByRecorderIndex.mockResolvedValue([0, 2]);
    streamsRedisMock.getPositionsByRecordIndex.mockResolvedValue([1]);
    streamsRedisMock.getRecorderCursor.mockResolvedValue(0);
    streamsRedisMock.getRecordCursor.mockResolvedValue(0);
    streamsRedisMock.getIndex.mockResolvedValue(0);
    streamsRedisMock.findClosestByTimestamp.mockResolvedValue(null);
  });

  afterEach(() => {
    setFaceMaskRunning(false);
    setProjectMode(false);
    vi.restoreAllMocks();
  });

  test("recorderIndex は同一端末のバッファだけを順番に送り、末尾で先頭に戻る", async () => {
    let cursor = 0;
    streamsRedisMock.getRecorderCursor.mockImplementation(async () => cursor);
    streamsRedisMock.setRecorderCursor.mockImplementation(
      async (_name: string, _recorderIndex: number, value: number) => {
        cursor = value;
      },
    );

    await execStream("PLAYBACK", undefined, undefined, undefined, undefined, 1);

    expect(streamsRedisMock.getPositionsByRecorderIndex).toHaveBeenCalledWith(
      "PLAYBACK",
      1,
    );
    expect(streamsRedisMock.get).toHaveBeenLastCalledWith("PLAYBACK", 0);
    expect(streamEmitMock).toHaveBeenCalledTimes(1);
    const first = streamEmitMock.mock.calls[0][0] as { video: string };
    expect(first.video).toBe("v0");

    await execStream("PLAYBACK", "target", undefined, undefined, undefined, 1);
    expect(streamsRedisMock.get).toHaveBeenLastCalledWith("PLAYBACK", 2);

    await execStream("PLAYBACK", "target", undefined, undefined, undefined, 1);
    expect(streamsRedisMock.get).toHaveBeenLastCalledWith("PLAYBACK", 0);
  });

  test("recorderIndex の対象が無ければ全バッファへ落とさず停止する", async () => {
    streamsRedisMock.getPositionsByRecorderIndex.mockResolvedValue([]);

    await execStream("PLAYBACK", undefined, undefined, undefined, undefined, 1);

    expect(streamsRedisMock.get).not.toHaveBeenCalled();
    expect(streamsRedisMock.getIndex).not.toHaveBeenCalled();
    expect(streamEmitMock).not.toHaveBeenCalled();
    expect(stringEmitMock).toHaveBeenCalledWith("NO BUFFER: PLAYBACK 1", true);
    expect(state.currentState.stream.PLAYBACK).not.toBe(true);
  });

  test("RANDOM 中も recorderIndex のバッファ内だけで選ぶ", async () => {
    state.streamState.random.PLAYBACK = true;
    const random = vi.spyOn(Math, "random").mockReturnValue(0.9);

    await execStream("PLAYBACK", undefined, undefined, undefined, undefined, 1);

    expect(streamsRedisMock.getRandom).not.toHaveBeenCalled();
    expect(streamsRedisMock.get).toHaveBeenCalledTimes(1);
    expect([0, 2]).toContain(streamsRedisMock.get.mock.calls[0][1]);
    random.mockRestore();
  });

  test("recordIndex の対象が無ければ全バッファへ落とさない", async () => {
    streamsRedisMock.getPositionsByRecordIndex.mockResolvedValue([]);

    await execStream("PLAYBACK", undefined, undefined, 7);

    expect(streamsRedisMock.get).not.toHaveBeenCalled();
    expect(streamsRedisMock.getIndex).not.toHaveBeenCalled();
    expect(streamEmitMock).not.toHaveBeenCalled();
    expect(stringEmitMock).toHaveBeenCalledWith("NO BUFFER: PLAYBACK 7", true);
  });

  test("recordIndex 指定時はそのセッションのバッファを送る", async () => {
    streamsRedisMock.getPositionsByRecordIndex.mockResolvedValue([1]);

    await execStream("PLAYBACK", undefined, undefined, 7);

    expect(streamsRedisMock.getPositionsByRecordIndex).toHaveBeenCalledWith(
      "PLAYBACK",
      7,
    );
    expect(streamsRedisMock.get).toHaveBeenCalledWith("PLAYBACK", 1);
    expect(streamEmitMock).toHaveBeenCalledTimes(1);
  });

  test("FACEMASK 実行中は PLAYBACK を送出しない", async () => {
    setFaceMaskRunning(true);

    await execStream("PLAYBACK");

    expect(streamsRedisMock.get).not.toHaveBeenCalled();
    expect(streamEmitMock).not.toHaveBeenCalled();
    expect(state.currentState.stream.PLAYBACK).not.toBe(true);
  });

  test("FACEMASK 実行中は PLAYBACK_MASKED も送出しない", async () => {
    setFaceMaskRunning(true, "PLAYBACK");

    await execStream("PLAYBACK_MASKED");

    expect(streamsRedisMock.get).not.toHaveBeenCalled();
    expect(streamEmitMock).not.toHaveBeenCalled();
  });

  test("絞り込み無しは従来どおりグローバル index で再生する", async () => {
    setPlaybackFilter({ kind: "recorderIndex", index: 9 });

    await execStream("PLAYBACK", undefined, undefined, undefined);

    expect(getPlaybackFilter()).toBeNull();
    expect(streamsRedisMock.getIndex).toHaveBeenCalledWith("PLAYBACK");
    expect(streamsRedisMock.get).toHaveBeenCalledWith("PLAYBACK", 0);
    expect(streamsRedisMock.incrementIndex).toHaveBeenCalledWith("PLAYBACK");
    expect(streamEmitMock).toHaveBeenCalledTimes(1);
  });

  test("開始時は顔認識の所有権を解除し、次チャンクの継続要求では維持する", async () => {
    ownFaceDetectStream("c1", "PLAYBACK");
    expect(isFaceDetectOwnedStream("PLAYBACK")).toBe(true);

    // 継続要求（streamReqFromClient 経由）では所有権を解除しない。
    await execStream(
      "PLAYBACK",
      "target",
      undefined,
      undefined,
      undefined,
      undefined,
      { continuation: true },
    );
    expect(isFaceDetectOwnedStream("PLAYBACK")).toBe(true);

    // ユーザー操作等による開始呼び出しでは従来どおり解除する。
    await execStream("PLAYBACK", "target");
    expect(isFaceDetectOwnedStream("PLAYBACK")).toBe(false);
  });

  test("プロジェクトモードでは実効サンプルレートの側で宛先解決する", async () => {
    setProjectMode(true);
    state.sampleRateState.sampleRate.PLAYBACK = 11025;

    await execStream("PLAYBACK");

    expect(resolveStreamTargetMock).toHaveBeenCalledWith(
      "PLAYBACK",
      undefined,
      undefined,
      "project",
    );
    expect(streamEmitMock).toHaveBeenCalledWith(
      expect.objectContaining({ sampleRate: 11025 }),
      "target",
    );

    state.sampleRateState.sampleRate.PLAYBACK = 44100;
    await execStream("PLAYBACK");

    expect(resolveStreamTargetMock).toHaveBeenLastCalledWith(
      "PLAYBACK",
      undefined,
      undefined,
      "normal",
    );
  });

  test("プロジェクトモードで許容側に宛先が無ければバッファを消費しない", async () => {
    setProjectMode(true);
    state.sampleRateState.sampleRate.PLAYBACK = 11025;
    resolveStreamTargetMock.mockReturnValueOnce("");

    await execStream("PLAYBACK");

    expect(streamsRedisMock.getIndex).not.toHaveBeenCalled();
    expect(streamsRedisMock.get).not.toHaveBeenCalled();
    expect(streamEmitMock).not.toHaveBeenCalled();
  });
});
