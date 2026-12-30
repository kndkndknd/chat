import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  currentState: { stream: { CHAT: true } },
  pickupChatInputTarget: vi.fn(() => "in-client"),
  resolveEffectiveSampleRate: vi.fn(() => 44100),
  routingSideForSampleRate: vi.fn(() => undefined),
  chatReqEmit: vi.fn(),
}));

vi.mock("../../src/state", () => ({
  currentState: mocks.currentState,
}));
vi.mock("../../src/socket/ioEmit", () => ({
  chatReqEmit: mocks.chatReqEmit,
}));
vi.mock("../../src/project/projectMode", () => ({
  routingSideForSampleRate: mocks.routingSideForSampleRate,
}));
vi.mock("../../src/stream/effectiveSampleRate", () => ({
  resolveEffectiveSampleRate: mocks.resolveEffectiveSampleRate,
}));
vi.mock("../../src/stream/pickupStreamTarget", () => ({
  pickupChatInputTarget: mocks.pickupChatInputTarget,
}));

import { handleChatInputRequest } from "../../src/stream/chatInputRequest";

describe("handleChatInputRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentState.stream.CHAT = true;
    mocks.pickupChatInputTarget.mockReturnValue("in-client");
  });

  it("CHAT 実行中は IN 候補へ chatReqFromServer を送る", () => {
    expect(handleChatInputRequest()).toBe("in-client");

    expect(mocks.pickupChatInputTarget).toHaveBeenCalledWith({
      side: undefined,
    });
    expect(mocks.chatReqEmit).toHaveBeenCalledWith("in-client");
  });

  it("CHAT 停止中は何もしない", () => {
    mocks.currentState.stream.CHAT = false;

    expect(handleChatInputRequest()).toBe("");
    expect(mocks.pickupChatInputTarget).not.toHaveBeenCalled();
    expect(mocks.chatReqEmit).not.toHaveBeenCalled();
  });

  it("IN 候補が無ければ送信しない", () => {
    mocks.pickupChatInputTarget.mockReturnValue("");

    expect(handleChatInputRequest()).toBe("");
    expect(mocks.chatReqEmit).not.toHaveBeenCalled();
  });
});
