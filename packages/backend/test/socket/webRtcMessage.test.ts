import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEBRTC_CLIENT_TO_SERVER } from "../../src/socket/webRtcEvents";

const mocks = vi.hoisted(() => ({
  relayWebRtcOffer: vi.fn(),
  relayWebRtcAnswer: vi.fn(),
  relayWebRtcIce: vi.fn(),
  endWebRtcCallFromClient: vi.fn(),
}));

vi.mock("../../src/webRTC/callSession", () => ({
  relayWebRtcOffer: mocks.relayWebRtcOffer,
  relayWebRtcAnswer: mocks.relayWebRtcAnswer,
  relayWebRtcIce: mocks.relayWebRtcIce,
  endWebRtcCallFromClient: mocks.endWebRtcCallFromClient,
}));

import { handleWebRtcSignalMessage } from "../../src/socket/webRtcMessage";

const offer = { type: "offer", sdp: "v=0" };
const answer = { type: "answer", sdp: "v=0" };
const candidate = {
  candidate: "candidate:1 1 UDP 1 127.0.0.1 9999 typ host",
  sdpMid: "0",
  sdpMLineIndex: 0,
};

describe("socket/webRtcMessage", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it("WebRTC 以外のイベントは false を返す", () => {
    expect(
      handleWebRtcSignalMessage("chatFromClient", {}, "client-1"),
    ).toBe(false);
    expect(mocks.relayWebRtcOffer).not.toHaveBeenCalled();
  });

  it("offer を検証して offerer から answerer へ転送する", () => {
    expect(
      handleWebRtcSignalMessage(
        WEBRTC_CLIENT_TO_SERVER.OFFER,
        { callId: "call-1", to: "client-2", offer },
        "client-1",
      ),
    ).toBe(true);
    expect(mocks.relayWebRtcOffer).toHaveBeenCalledWith(
      "client-1",
      "call-1",
      "client-2",
      offer,
    );
  });

  it("answer を検証して answerer から offerer へ転送する", () => {
    handleWebRtcSignalMessage(
      WEBRTC_CLIENT_TO_SERVER.ANSWER,
      { callId: "call-1", to: "client-1", answer },
      "client-2",
    );
    expect(mocks.relayWebRtcAnswer).toHaveBeenCalledWith(
      "client-2",
      "call-1",
      "client-1",
      answer,
    );
  });

  it("ICE candidate を検証して転送する", () => {
    handleWebRtcSignalMessage(
      WEBRTC_CLIENT_TO_SERVER.ICE,
      { callId: "call-1", to: "client-2", candidate },
      "client-1",
    );
    expect(mocks.relayWebRtcIce).toHaveBeenCalledWith(
      "client-1",
      "call-1",
      "client-2",
      candidate,
    );
  });

  it("通話終了要求を検証して渡す", () => {
    handleWebRtcSignalMessage(
      WEBRTC_CLIENT_TO_SERVER.CALL_END,
      { callId: "call-1" },
      "client-1",
    );
    expect(mocks.endWebRtcCallFromClient).toHaveBeenCalledWith(
      "client-1",
      "call-1",
    );
  });

  it("向きの異なる SDP・過大な ID・不正な candidate は転送しない", () => {
    // offer イベントに answer を入れる、answer イベントに offer を入れる。
    handleWebRtcSignalMessage(
      WEBRTC_CLIENT_TO_SERVER.OFFER,
      { callId: "call-1", to: "client-2", offer: answer },
      "client-1",
    );
    handleWebRtcSignalMessage(
      WEBRTC_CLIENT_TO_SERVER.ANSWER,
      { callId: "call-1", to: "client-1", answer: offer },
      "client-2",
    );
    handleWebRtcSignalMessage(
      WEBRTC_CLIENT_TO_SERVER.OFFER,
      { callId: "x".repeat(129), to: "client-2", offer },
      "client-1",
    );
    handleWebRtcSignalMessage(
      WEBRTC_CLIENT_TO_SERVER.ICE,
      { callId: "call-1", to: "client-2", candidate: { candidate: 1 } },
      "client-1",
    );

    expect(mocks.relayWebRtcOffer).not.toHaveBeenCalled();
    expect(mocks.relayWebRtcAnswer).not.toHaveBeenCalled();
    expect(mocks.relayWebRtcIce).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(4);
  });

  it("callId / to がないペイロードは破棄する", () => {
    handleWebRtcSignalMessage(
      WEBRTC_CLIENT_TO_SERVER.OFFER,
      { to: "client-2", offer },
      "client-1",
    );
    handleWebRtcSignalMessage(
      WEBRTC_CLIENT_TO_SERVER.CALL_END,
      {},
      "client-1",
    );

    expect(mocks.relayWebRtcOffer).not.toHaveBeenCalled();
    expect(mocks.endWebRtcCallFromClient).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });
});
