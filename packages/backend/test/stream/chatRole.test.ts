import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  streamState: {
    chatIn: [] as number[],
    chatOut: [] as number[],
  },
  clientState: {
    client: {} as Record<string, { index: number }>,
  },
  emitTo: vi.fn(),
  globalEmit: vi.fn(),
}));

vi.mock("../../src/state", () => ({
  streamState: mocks.streamState,
  clientState: mocks.clientState,
}));
vi.mock("../../src/state/states/ioState", () => ({
  ioState: {
    io: {
      to: (id: string) => ({
        emit: (event: string, data: unknown) => mocks.emitTo(id, event, data),
      }),
      emit: mocks.globalEmit,
    },
  },
}));

import {
  broadcastChatRoles,
  isChatOutputRecipient,
  isClientInChatRole,
  parseChatIndexList,
} from "../../src/stream/chatRole";

describe("chatRole", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.streamState.chatIn = [];
    mocks.streamState.chatOut = [];
    mocks.clientState.client = {
      c0: { index: 0 },
      c1: { index: 1 },
      c2: { index: 2 },
    };
  });

  it("カンマ区切りの index をパースし重複を除去する", () => {
    expect(parseChatIndexList("0,1,3")).toEqual([0, 1, 3]);
    expect(parseChatIndexList("2, 2 , 0")).toEqual([2, 0]);
    expect(parseChatIndexList("0,,1")).toBeNull();
    expect(parseChatIndexList("0,a")).toBeNull();
    expect(parseChatIndexList("-1,2")).toBeNull();
    expect(parseChatIndexList("1.5,2")).toBeNull();
    expect(parseChatIndexList("")).toBeNull();
  });

  it("未設定時は全端末を IN/OUT として扱う", () => {
    expect(isClientInChatRole("c0", "in")).toBe(true);
    expect(isClientInChatRole("c0", "out")).toBe(true);
    expect(isChatOutputRecipient("any")).toBe(true);
  });

  it("設定時は index 一致で判定する", () => {
    mocks.streamState.chatIn = [0, 2];
    mocks.streamState.chatOut = [1];

    expect(isClientInChatRole("c0", "in")).toBe(true);
    expect(isClientInChatRole("c1", "in")).toBe(false);
    expect(isClientInChatRole("c2", "in")).toBe(true);
    expect(isClientInChatRole("c0", "out")).toBe(false);
    expect(isClientInChatRole("c1", "out")).toBe(true);
    expect(isClientInChatRole("unknown", "in")).toBe(false);
    expect(isChatOutputRecipient("c1")).toBe(true);
    expect(isChatOutputRecipient("c0")).toBe(false);
  });

  it("broadcastChatRoles は各クライアントへ in/out を送る", () => {
    mocks.streamState.chatIn = [0];
    mocks.streamState.chatOut = [2];

    broadcastChatRoles();

    expect(mocks.emitTo).toHaveBeenCalledWith("c0", "chatRoleFromServer", {
      in: true,
      out: false,
    });
    expect(mocks.emitTo).toHaveBeenCalledWith("c1", "chatRoleFromServer", {
      in: false,
      out: false,
    });
    expect(mocks.emitTo).toHaveBeenCalledWith("c2", "chatRoleFromServer", {
      in: false,
      out: true,
    });
  });
});
