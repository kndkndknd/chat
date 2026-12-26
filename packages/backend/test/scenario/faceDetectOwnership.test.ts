import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cmdEmit: vi.fn(),
  clearLoop: vi.fn(),
  clearPlaybackFilter: vi.fn(),
  cmdState: {
    FADE: { IN: 0, OUT: 2 },
    GAIN: { WHITENOISE: 0.5, FEEDBACK: 0.6, SINEWAVE: 0.2 },
    PORTAMENT: 0.1,
  },
  currentState: {
    cmd: {
      WHITENOISE: [] as string[],
      FEEDBACK: [] as string[],
    },
    sinewave: {} as Record<string, number>,
    stream: {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
    } as Record<string, boolean>,
  },
  previousState: {
    cmd: {
      WHITENOISE: [] as string[],
      FEEDBACK: [] as string[],
    },
    sinewave: {} as Record<string, number>,
    stream: {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
    } as Record<string, boolean>,
  },
}));

vi.mock("../../src/state", () => ({
  cmdState: mocks.cmdState,
  currentState: mocks.currentState,
  previousState: mocks.previousState,
}));
vi.mock("../../src/socket/ioEmit", () => ({ cmdEmit: mocks.cmdEmit }));
vi.mock("../../src/stream/loop/clearLoop", () => ({
  clearLoop: mocks.clearLoop,
}));
vi.mock("../../src/stream/playbackFilter", () => ({
  clearPlaybackFilter: mocks.clearPlaybackFilter,
}));

import {
  cleanupFaceDetectResources,
  ownFaceDetectCommand,
  ownFaceDetectSinewave,
  ownFaceDetectStream,
  receiveFaceDetectStatus,
  releaseAllFaceDetectOwnership,
  releaseFaceDetectCommand,
  releaseFaceDetectSinewave,
  releaseFaceDetectStream,
  releaseFaceDetectTarget,
} from "../../src/scenario/faceDetectOwnership";

describe("faceDetectOwnership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    releaseAllFaceDetectOwnership();
    cleanupFaceDetectResources("c1");
    cleanupFaceDetectResources("c2");
    mocks.currentState.cmd = { WHITENOISE: [], FEEDBACK: [] };
    mocks.currentState.sinewave = {};
    mocks.currentState.stream = {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
    };
    mocks.previousState.cmd = { WHITENOISE: [], FEEDBACK: [] };
    mocks.previousState.sinewave = {};
    mocks.previousState.stream = {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
    };
  });

  it("2回連続失敗で所有しているコマンド・サイン波・ストリームだけを停止する", () => {
    mocks.currentState.cmd.WHITENOISE = ["c1", "c2"];
    mocks.currentState.sinewave.c1 = 440;
    mocks.currentState.stream.PLAYBACK = true;

    ownFaceDetectCommand("c1", "WHITENOISE", "c1");
    ownFaceDetectSinewave("c1", "c1", 440);
    ownFaceDetectStream("c1", "PLAYBACK");

    receiveFaceDetectStatus("c1", false);
    expect(mocks.currentState.cmd.WHITENOISE).toEqual(["c1", "c2"]);
    expect(mocks.currentState.sinewave.c1).toBe(440);
    expect(mocks.currentState.stream.PLAYBACK).toBe(true);
    expect(mocks.cmdEmit).not.toHaveBeenCalled();

    receiveFaceDetectStatus("c1", false);

    expect(mocks.currentState.cmd.WHITENOISE).toEqual(["c2"]);
    expect(mocks.currentState.sinewave).toEqual({});
    expect(mocks.currentState.stream.PLAYBACK).toBe(false);
    expect(mocks.cmdEmit).toHaveBeenCalledWith(["c1"], {
      cmd: "WHITENOISE",
      flag: false,
      fade: 2,
      gain: 0.5,
      silent: true,
    });
    expect(mocks.cmdEmit).toHaveBeenCalledWith(["c1"], {
      cmd: "SINEWAVE",
      value: 440,
      flag: false,
      fade: 2,
      portament: 0.1,
      gain: 0.2,
      silent: true,
    });
    expect(mocks.clearLoop).toHaveBeenCalledWith("PLAYBACK");
    expect(mocks.clearPlaybackFilter).toHaveBeenCalledTimes(1);
  });

  it("検出成功で連続失敗回数がリセットされる", () => {
    mocks.currentState.cmd.FEEDBACK = ["c1"];
    ownFaceDetectCommand("c1", "FEEDBACK", "c1");

    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", true);
    receiveFaceDetectStatus("c1", false);
    expect(mocks.currentState.cmd.FEEDBACK).toEqual(["c1"]);
    expect(mocks.cmdEmit).not.toHaveBeenCalled();

    receiveFaceDetectStatus("c1", false);
    expect(mocks.currentState.cmd.FEEDBACK).toEqual([]);
  });

  it("3回目以降の失敗で停止処理を繰り返さない", () => {
    mocks.currentState.stream.TIMELAPSE = true;
    ownFaceDetectStream("c1", "TIMELAPSE");

    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", false);

    expect(mocks.clearLoop).toHaveBeenCalledTimes(1);
  });

  it("顔認識と関係なく開始されたコマンド・サイン波・ストリームは停止しない", () => {
    mocks.currentState.cmd.FEEDBACK = ["c1"];
    mocks.currentState.sinewave.c1 = 440;
    mocks.currentState.stream.EMPTY = true;

    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", false);

    expect(mocks.currentState.cmd.FEEDBACK).toEqual(["c1"]);
    expect(mocks.currentState.sinewave.c1).toBe(440);
    expect(mocks.currentState.stream.EMPTY).toBe(true);
    expect(mocks.cmdEmit).not.toHaveBeenCalled();
    expect(mocks.clearLoop).not.toHaveBeenCalled();
  });

  it("外部操作で所有権が解除されたリソースは停止しない", () => {
    mocks.currentState.cmd.WHITENOISE = ["c1"];
    mocks.currentState.sinewave.c1 = 440;
    mocks.currentState.stream.PLAYBACK = true;
    ownFaceDetectCommand("c1", "WHITENOISE", "c1");
    ownFaceDetectSinewave("c1", "c1", 440);
    ownFaceDetectStream("c1", "PLAYBACK");

    releaseFaceDetectCommand("WHITENOISE", "c1");
    releaseFaceDetectSinewave("c1");
    releaseFaceDetectStream("PLAYBACK");

    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", false);

    expect(mocks.currentState.cmd.WHITENOISE).toEqual(["c1"]);
    expect(mocks.currentState.sinewave.c1).toBe(440);
    expect(mocks.currentState.stream.PLAYBACK).toBe(true);
    expect(mocks.cmdEmit).not.toHaveBeenCalled();
    expect(mocks.clearLoop).not.toHaveBeenCalled();
  });

  it("releaseFaceDetectTarget は指定端末のコマンド・サイン波所有権だけ解除し、他の端末は残す", () => {
    mocks.currentState.cmd.WHITENOISE = ["c1", "c2"];
    mocks.currentState.sinewave.c1 = 440;
    mocks.currentState.sinewave.c2 = 880;
    ownFaceDetectCommand("c1", "WHITENOISE", "c1");
    ownFaceDetectCommand("c2", "WHITENOISE", "c2");
    ownFaceDetectSinewave("c1", "c1", 440);
    ownFaceDetectSinewave("c2", "c2", 880);

    releaseFaceDetectTarget("c1");

    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", false);
    expect(mocks.currentState.cmd.WHITENOISE).toEqual(["c1", "c2"]);
    expect(mocks.currentState.sinewave.c1).toBe(440);
    expect(mocks.cmdEmit).not.toHaveBeenCalled();

    receiveFaceDetectStatus("c2", false);
    receiveFaceDetectStatus("c2", false);
    expect(mocks.currentState.cmd.WHITENOISE).toEqual(["c1"]);
    expect(mocks.currentState.sinewave.c2).toBeUndefined();
    expect(mocks.cmdEmit).toHaveBeenCalledWith(["c2"], {
      cmd: "WHITENOISE",
      flag: false,
      fade: 2,
      gain: 0.5,
      silent: true,
    });
  });

  it("同じ端末が複数ストリームを所有している場合は失敗時にまとめて停止する", () => {
    mocks.currentState.stream.PLAYBACK = true;
    mocks.currentState.stream.TIMELAPSE = true;
    ownFaceDetectStream("c1", "PLAYBACK");
    ownFaceDetectStream("c1", "TIMELAPSE");

    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", false);

    expect(mocks.currentState.stream.PLAYBACK).toBe(false);
    expect(mocks.currentState.stream.TIMELAPSE).toBe(false);
    expect(mocks.clearLoop).toHaveBeenCalledWith("PLAYBACK");
    expect(mocks.clearLoop).toHaveBeenCalledWith("TIMELAPSE");
  });

  it("ストリームの所有権が複数端末にある場合は最後の端末が失敗するまで停止しない", () => {
    mocks.currentState.stream.PLAYBACK = true;
    ownFaceDetectStream("c1", "PLAYBACK");
    ownFaceDetectStream("c2", "PLAYBACK");

    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", false);
    expect(mocks.currentState.stream.PLAYBACK).toBe(true);
    expect(mocks.clearLoop).not.toHaveBeenCalled();

    receiveFaceDetectStatus("c2", false);
    receiveFaceDetectStatus("c2", false);
    expect(mocks.currentState.stream.PLAYBACK).toBe(false);
    expect(mocks.clearLoop).toHaveBeenCalledWith("PLAYBACK");
  });

  it("cleanupFaceDetectResources は失敗回数を待たずに所有リソースを停止する", () => {
    mocks.currentState.stream.CHAT = true;
    mocks.currentState.cmd.FEEDBACK = ["c1"];
    ownFaceDetectStream("c1", "CHAT");
    ownFaceDetectCommand("c1", "FEEDBACK", "c1");

    cleanupFaceDetectResources("c1");

    expect(mocks.currentState.stream.CHAT).toBe(false);
    expect(mocks.currentState.cmd.FEEDBACK).toEqual([]);
    expect(mocks.clearLoop).toHaveBeenCalledWith("CHAT");
  });

  it("所有サイン波の周波数が変わっている場合は停止しない", () => {
    mocks.currentState.sinewave.c1 = 880;
    ownFaceDetectSinewave("c1", "c1", 440);

    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", false);

    expect(mocks.currentState.sinewave.c1).toBe(880);
    expect(mocks.cmdEmit).not.toHaveBeenCalled();
  });
});
