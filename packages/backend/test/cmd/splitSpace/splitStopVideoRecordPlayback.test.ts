import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stringEmit: vi.fn(),
  cmdEmit: vi.fn(),
  execStop: vi.fn(),
  stopStream: vi.fn(),
  stopAllTorches: vi.fn(),
  stopVideoChat: vi.fn(),
  stopVideoRecord: vi.fn(),
  stopVideoPlayback: vi.fn(),
  currentState: {
    stream: { PLAYBACK: true, CHAT: true } as Record<string, boolean>,
    cmd: { WHITENOISE: ["c1"] } as Record<string, string[]>,
    sinewave: { c1: 440 } as Record<string, number>,
    WHOLE: true,
  },
  previousState: {
    stream: {} as Record<string, boolean>,
    cmd: {} as Record<string, string[]>,
    sinewave: {} as Record<string, number>,
  },
  clientState: { client: {} },
  cmdState: { FADE: { OUT: 1 } },
  wholeParams: { targetArr: [] as string[] },
}));

vi.mock("../../../src/socket/ioEmit", () => ({
  stringEmit: mocks.stringEmit,
  cmdEmit: mocks.cmdEmit,
}));
vi.mock("../../../src/cmd/execStop", () => ({ execStop: mocks.execStop }));
vi.mock("../../../src/cmd/splitSpace/stopStream", () => ({
  stopStream: mocks.stopStream,
}));
vi.mock("../../../src/cmd/execTorch", () => ({
  stopAllTorches: mocks.stopAllTorches,
}));
vi.mock("../../../src/media/videoChat", () => ({
  stopVideoChat: mocks.stopVideoChat,
}));
vi.mock("../../../src/media/videoRecord", () => ({
  stopVideoRecord: mocks.stopVideoRecord,
}));
vi.mock("../../../src/media/videoPlayback", () => ({
  stopVideoPlayback: mocks.stopVideoPlayback,
}));
vi.mock("../../../src/cmd/notTargetEmit", () => ({ notTargetEmit: vi.fn() }));
vi.mock("../../../src/state", () => ({
  currentState: mocks.currentState,
  previousState: mocks.previousState,
  clientState: mocks.clientState,
  cmdState: mocks.cmdState,
}));
vi.mock("../../../src/data/list/wholeParams", () => ({
  wholeParams: mocks.wholeParams,
}));

import { splitStop } from "../../../src/cmd/splitSpace/splitStop";

describe("splitStop VIDEORECORD / VIDEOPLAYBACK", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentState.stream = { PLAYBACK: true, CHAT: true };
    mocks.currentState.cmd = { WHITENOISE: ["c1"] };
    mocks.currentState.sinewave = { c1: 440 };
    mocks.currentState.WHOLE = true;
  });

  it("STOP VIDEORECORD は録画だけを停止し、キュー以外の他機能を止めない", () => {
    splitStop(["STOP", "VIDEORECORD"]);

    expect(mocks.stopVideoRecord).toHaveBeenCalledTimes(1);
    expect(mocks.stopVideoPlayback).not.toHaveBeenCalled();
    expect(mocks.stopVideoChat).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith("STOP VIDEORECORD");
    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.stopStream).not.toHaveBeenCalled();
    expect(mocks.stopAllTorches).not.toHaveBeenCalled();
    expect(mocks.currentState.stream).toEqual({ PLAYBACK: true, CHAT: true });
  });

  it("STOP VIDEOPLAYBACK は再生だけを停止し、録画を止めない", () => {
    splitStop(["STOP", "VIDEOPLAYBACK"]);

    expect(mocks.stopVideoPlayback).toHaveBeenCalledTimes(1);
    expect(mocks.stopVideoRecord).not.toHaveBeenCalled();
    expect(mocks.stopVideoChat).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith("STOP VIDEOPLAYBACK");
    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.currentState.cmd).toEqual({ WHITENOISE: ["c1"] });
  });
});
