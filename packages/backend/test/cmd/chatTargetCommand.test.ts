import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamState: {
    chatIn: [] as number[],
    chatOut: [] as number[],
  },
  stringEmit: vi.fn(),
  broadcastChatRoles: vi.fn(),
}));

vi.mock("../../src/state", () => ({ streamState: mocks.streamState }));
vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: mocks.stringEmit,
}));
vi.mock("../../src/stream/chatRole", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/stream/chatRole")>();
  return {
    ...actual,
    broadcastChatRoles: mocks.broadcastChatRoles,
  };
});

import {
  clearChatTargets,
  setChatTargetIndices,
} from "../../src/cmd/chatTargetCommand";

describe("chatTargetCommand", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.streamState.chatIn = [];
    mocks.streamState.chatOut = [];
  });

  it("CHAT IN で入力端末 index を設定する", () => {
    expect(setChatTargetIndices("IN", "0,1,3", "c1")).toBe(true);

    expect(mocks.streamState.chatIn).toEqual([0, 1, 3]);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "CHAT IN: 0,1,3",
      true,
      "c1",
    );
    expect(mocks.broadcastChatRoles).toHaveBeenCalledTimes(1);
  });

  it("CHAT OUT で出力端末 index を設定する", () => {
    expect(setChatTargetIndices("OUT", "0,2,4", "c1")).toBe(true);

    expect(mocks.streamState.chatOut).toEqual([0, 2, 4]);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "CHAT OUT: 0,2,4",
      true,
      "c1",
    );
  });

  it("ALL で各設定を空に戻す", () => {
    mocks.streamState.chatIn = [0, 1];
    mocks.streamState.chatOut = [2];

    expect(setChatTargetIndices("IN", "ALL", "c1")).toBe(true);
    expect(mocks.streamState.chatIn).toEqual([]);
    expect(mocks.streamState.chatOut).toEqual([2]);

    expect(setChatTargetIndices("OUT", "all", "c1")).toBe(true);
    expect(mocks.streamState.chatOut).toEqual([]);
  });

  it("不正な index は設定を変更せずエラーを表示する", () => {
    mocks.streamState.chatIn = [0];

    expect(setChatTargetIndices("IN", "0,x", "c1")).toBe(false);
    expect(mocks.streamState.chatIn).toEqual([0]);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "CHAT IN: invalid index list",
      true,
      "c1",
    );
    expect(mocks.broadcastChatRoles).not.toHaveBeenCalled();

    expect(setChatTargetIndices("OUT", undefined, "c1")).toBe(false);
    expect(mocks.streamState.chatOut).toEqual([]);
  });

  it("clearChatTargets は IN/OUT の両方を解除する", () => {
    mocks.streamState.chatIn = [0];
    mocks.streamState.chatOut = [1];

    clearChatTargets("c1");

    expect(mocks.streamState.chatIn).toEqual([]);
    expect(mocks.streamState.chatOut).toEqual([]);
    expect(mocks.stringEmit).toHaveBeenCalledWith("CHAT: ALL", true, "c1");
    expect(mocks.broadcastChatRoles).toHaveBeenCalledTimes(1);
  });
});
