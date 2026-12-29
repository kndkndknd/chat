import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execStop: vi.fn(),
  stopAllTorches: vi.fn(),
}));

vi.mock("../../../src/cmd/execStop", () => ({ execStop: mocks.execStop }));
vi.mock("../../../src/cmd/execTorch", () => ({
  stopAllTorches: mocks.stopAllTorches,
}));
vi.mock("../../../src/socket/ioEmit", () => ({
  stringEmit: vi.fn(),
  cmdEmit: vi.fn(),
}));
vi.mock("../../../src/cmd/notTargetEmit", () => ({ notTargetEmit: vi.fn() }));
vi.mock("../../../src/cmd/splitSpace/stopStream", () => ({
  stopStream: vi.fn(),
}));
vi.mock("../../../src/media/videoChat", () => ({
  stopVideoChat: vi.fn(),
}));
vi.mock("../../../src/state", () => ({
  currentState: { stream: {}, cmd: {} },
  previousState: { cmd: {} },
  clientState: { client: {} },
  cmdState: { FADE: { OUT: 1 } },
}));
vi.mock("../../../src/data/list/wholeParams", () => ({
  wholeParams: { targetArr: [] },
}));

import { splitStop } from "../../../src/cmd/splitSpace/splitStop";

describe("splitStop torch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("STOP ALL は全体停止と torch 消灯を行う", () => {
    splitStop(["STOP", "ALL"]);

    expect(mocks.execStop).toHaveBeenCalledWith("", "ALL");
    expect(mocks.stopAllTorches).toHaveBeenCalledTimes(1);
  });

  it("STOP STREAM は torch を消灯しない", () => {
    splitStop(["STOP", "STREAM"]);

    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.stopAllTorches).not.toHaveBeenCalled();
  });
});
