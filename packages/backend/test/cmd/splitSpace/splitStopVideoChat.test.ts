import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stringEmit: vi.fn(),
  cmdEmit: vi.fn(),
  execStop: vi.fn(),
  stopStream: vi.fn(),
  stopAllTorches: vi.fn(),
  stopVideoChat: vi.fn(),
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

describe("splitStop VIDEOCHAT", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentState.stream = { PLAYBACK: true, CHAT: true };
    mocks.currentState.cmd = { WHITENOISE: ["c1"] };
    mocks.currentState.sinewave = { c1: 440 };
    mocks.currentState.WHOLE = true;
  });

  it("STOP VIDEOCHAT は VIDEOCHAT だけを停止し、他ストリーム・コマンドを止めない", () => {
    splitStop(["STOP", "VIDEOCHAT"]);

    expect(mocks.stopVideoChat).toHaveBeenCalledTimes(1);
    expect(mocks.stringEmit).toHaveBeenCalledWith("STOP VIDEOCHAT");
    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.stopStream).not.toHaveBeenCalled();
    expect(mocks.stopAllTorches).not.toHaveBeenCalled();

    expect(mocks.currentState.stream).toEqual({ PLAYBACK: true, CHAT: true });
    expect(mocks.currentState.cmd).toEqual({ WHITENOISE: ["c1"] });
    expect(mocks.currentState.sinewave).toEqual({ c1: 440 });
    expect(mocks.currentState.WHOLE).toBe(true);
  });
});
