import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cmdEmit: vi.fn(),
  stopEmit: vi.fn(),
  voiceEmit: vi.fn(),
  stopVideoChat: vi.fn(),
  stopVideoRecord: vi.fn(),
  stopVideoPlayback: vi.fn(),
  clearLoop: vi.fn(),
  clearPlaybackFilter: vi.fn(),
  wholeParams: { targetArr: [] as string[] },
  cmdState: {
    FADE: { IN: 0, OUT: 2 },
    GAIN: { WHITENOISE: 0.5, FEEDBACK: 0.6, SINEWAVE: 0.2 },
    PORTAMENT: 0.1,
  },
  clientState: { client: {} as Record<string, { self?: boolean }> },
  currentState: {
    cmd: { WHITENOISE: [] as string[], FEEDBACK: [] as string[] },
    sinewave: {} as Record<string, number>,
    stream: {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
    } as Record<string, boolean>,
    WHOLE: false,
  },
  previousState: {
    cmd: { WHITENOISE: [] as string[], FEEDBACK: [] as string[] },
    sinewave: {} as Record<string, number>,
    stream: {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
    } as Record<string, boolean>,
  },
  streamState: {
    target: {} as Record<string, string[]>,
    pa: {} as Record<string, boolean>,
  },
}));

vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
  cmdState: mocks.cmdState,
  currentState: mocks.currentState,
  previousState: mocks.previousState,
  streamState: mocks.streamState,
}));
vi.mock("../../src/socket/ioEmit", () => ({
  cmdEmit: mocks.cmdEmit,
  stopEmit: mocks.stopEmit,
  voiceEmit: mocks.voiceEmit,
}));
vi.mock("../../src/stream/loop/clearLoop", () => ({
  clearLoop: mocks.clearLoop,
}));
vi.mock("../../src/stream/playbackFilter", () => ({
  clearPlaybackFilter: mocks.clearPlaybackFilter,
}));
vi.mock("../../src/media/videoChat", () => ({
  stopVideoChat: mocks.stopVideoChat,
}));
vi.mock("../../src/media/videoRecord", () => ({
  stopVideoRecord: mocks.stopVideoRecord,
}));
vi.mock("../../src/media/videoPlayback", () => ({
  stopVideoPlayback: mocks.stopVideoPlayback,
}));
vi.mock("../../src/data/list/wholeParams", () => ({
  wholeParams: mocks.wholeParams,
}));

import { execStop } from "../../src/cmd/execStop";
import {
  ownFaceDetectCommand,
  ownFaceDetectSinewave,
  receiveFaceDetectStatus,
  releaseAllFaceDetectOwnership,
} from "../../src/scenario/faceDetectOwnership";

describe("execStop の顔認識所有権", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    releaseAllFaceDetectOwnership();
    mocks.clientState.client = {
      c1: { self: true },
      c2: { self: false },
    };
    mocks.currentState.cmd = { WHITENOISE: [], FEEDBACK: [] };
    mocks.currentState.sinewave = {};
    mocks.currentState.stream = {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
    };
    mocks.currentState.WHOLE = false;
    mocks.previousState.cmd = { WHITENOISE: [], FEEDBACK: [] };
    mocks.previousState.sinewave = {};
    mocks.previousState.stream = {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
    };
    mocks.streamState.target = {};
    mocks.streamState.pa = {};
  });

  it("self 端末の STOP では停止した端末の所有権だけ解除し、他端末の所有権は残す", () => {
    mocks.currentState.cmd.FEEDBACK = ["c1", "c2"];
    mocks.currentState.sinewave.c1 = 440;
    mocks.currentState.sinewave.c2 = 880;
    ownFaceDetectCommand("c1", "FEEDBACK", "c1");
    ownFaceDetectCommand("c2", "FEEDBACK", "c2");
    ownFaceDetectSinewave("c1", "c1", 440);
    ownFaceDetectSinewave("c2", "c2", 880);

    execStop("c1", "ALL");

    // c1 の所有権は解除されているので失敗しても c2 に影響しない
    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", false);
    expect(mocks.cmdEmit).not.toHaveBeenCalled();

    // c2 の所有権は残っているので失敗で停止する
    receiveFaceDetectStatus("c2", false);
    receiveFaceDetectStatus("c2", false);
    expect(mocks.cmdEmit).toHaveBeenCalledWith(["c2"], {
      cmd: "FEEDBACK",
      flag: false,
      fade: 2,
      gain: 0.6,
      silent: true,
    });
    expect(mocks.cmdEmit).toHaveBeenCalledWith(["c2"], {
      cmd: "SINEWAVE",
      value: 880,
      flag: false,
      fade: 2,
      portament: 0.1,
      gain: 0.2,
      silent: true,
    });
  });

  it("client 指定の STOP でも停止した端末の所有権だけ解除する", () => {
    mocks.currentState.cmd.WHITENOISE = ["c1", "c2"];
    ownFaceDetectCommand("c1", "WHITENOISE", "c1");
    ownFaceDetectCommand("c2", "WHITENOISE", "c2");

    execStop("src", "ALL", "c1");

    receiveFaceDetectStatus("c1", false);
    receiveFaceDetectStatus("c1", false);
    expect(mocks.cmdEmit).not.toHaveBeenCalled();

    receiveFaceDetectStatus("c2", false);
    receiveFaceDetectStatus("c2", false);
    expect(mocks.cmdEmit).toHaveBeenCalledWith(["c2"], {
      cmd: "WHITENOISE",
      flag: false,
      fade: 2,
      gain: 0.5,
      silent: true,
    });
  });

  it("STOP は VIDEOCHAT / VIDEORECORD / VIDEOPLAYBACK をまとめて停止する", () => {
    execStop("", "ALL");

    expect(mocks.stopVideoChat).toHaveBeenCalledTimes(1);
    expect(mocks.stopVideoRecord).toHaveBeenCalledTimes(1);
    expect(mocks.stopVideoPlayback).toHaveBeenCalledTimes(1);
  });

  it("全体停止では全所有権を解除する", () => {
    mocks.currentState.cmd.WHITENOISE = ["c2"];
    ownFaceDetectCommand("c2", "WHITENOISE", "c2");

    execStop("", "ALL");
    // 全体停止で状態はクリアされるが、所有権も残っていないことを確認する
    mocks.currentState.cmd.WHITENOISE = ["c2"];

    receiveFaceDetectStatus("c2", false);
    receiveFaceDetectStatus("c2", false);
    expect(mocks.cmdEmit).not.toHaveBeenCalled();
  });
});
