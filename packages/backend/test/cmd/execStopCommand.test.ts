import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stopEmit: vi.fn(),
  voiceEmit: vi.fn(),
  endWebRtcCall: vi.fn(),
  clearLoop: vi.fn(),
  clientState: {
    client: { c1: { self: false } } as Record<string, { self: boolean }>,
  },
  cmdState: { FADE: { OUT: 0 } },
  streamState: {
    target: { CHAT: [] as string[] },
    pa: { CHAT: false },
  },
  currentState: {
    WHOLE: true,
    cmd: { CLICK: [] as string[] },
    sinewave: {} as Record<string, number>,
    stream: { CHAT: true },
  },
  previousState: {
    cmd: {} as Record<string, string[]>,
    sinewave: {} as Record<string, number>,
    stream: {} as Record<string, boolean>,
  },
  wholeParams: {
    frequency: { min: 20, max: 20000 },
    length: { min: 200, max: 10000 },
    targetArr: [] as string[],
  },
}));

vi.mock("../../src/socket/ioEmit", () => ({
  stopEmit: mocks.stopEmit,
  voiceEmit: mocks.voiceEmit,
}));
vi.mock("../../src/stream/loop/clearLoop", () => ({
  clearLoop: mocks.clearLoop,
}));
vi.mock("../../src/data/list/wholeParams", () => ({
  wholeParams: mocks.wholeParams,
}));
vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
  cmdState: mocks.cmdState,
  streamState: mocks.streamState,
  currentState: mocks.currentState,
  previousState: mocks.previousState,
}));
vi.mock("../../src/webRTC/callSession", () => ({
  endWebRtcCall: mocks.endWebRtcCall,
}));

import { execStopCommand } from "../../src/cmd/execStop";

describe("execStopCommand", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentState.WHOLE = true;
    mocks.currentState.stream.CHAT = true;
    mocks.streamState.target.CHAT = [];
    mocks.streamState.pa.CHAT = false;
    mocks.wholeParams.targetArr = ["c1"];
  });

  it("通常の停止処理後に WebRTC 通話を stop 理由で終了する", () => {
    execStopCommand("", "ALL");

    expect(mocks.currentState.WHOLE).toBe(false);
    expect(mocks.currentState.stream.CHAT).toBe(false);
    expect(mocks.streamState.target.CHAT).toEqual([]);
    expect(mocks.clearLoop).toHaveBeenCalledTimes(1);
    expect(mocks.endWebRtcCall).toHaveBeenCalledWith("stop");
  });

  it("入力元が指定された場合は STOP を読み上げる", () => {
    execStopCommand("c1", "ALL");

    expect(mocks.voiceEmit).toHaveBeenCalledWith("STOP", "c1");
    expect(mocks.endWebRtcCall).toHaveBeenCalledWith("stop");
  });
});
