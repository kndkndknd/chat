import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  chatReq: vi.fn(),
}));

vi.mock("../../src/stream/chatReq", () => ({ chatReq: mocks.chatReq }));

import { requestChatInput } from "../../src/stream/requestChatInput";
import { chatRoleState, socketState } from "../../src/state";

describe("requestChatInput", () => {
  const socket = {
    id: "client-1",
    emit: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    chatRoleState.in = true;
    chatRoleState.out = true;
    socketState.socket = socket as any;
    socketState.socketId = "client-1";
  });

  it("IN の端末は従来どおり chatReq で自分の入力を開始する", () => {
    requestChatInput(socket as any);

    expect(mocks.chatReq).toHaveBeenCalledWith("client-1");
    expect(socket.emit).not.toHaveBeenCalled();
  });

  it("IN でない端末は chatInputRequestFromClient を送信する", () => {
    chatRoleState.in = false;

    requestChatInput(socket as any);

    expect(mocks.chatReq).not.toHaveBeenCalled();
    expect(socket.emit).toHaveBeenCalledWith("chatInputRequestFromClient");
  });
});
