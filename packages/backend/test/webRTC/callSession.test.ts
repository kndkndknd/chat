import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type TestClient = {
  snowLeopard: boolean;
  stream: boolean;
};

const mocks = vi.hoisted(() => ({
  webRtcCallStartEmit: vi.fn(),
  webRtcOfferEmit: vi.fn(),
  webRtcAnswerEmit: vi.fn(),
  webRtcIceEmit: vi.fn(),
  webRtcCallEndEmit: vi.fn(),
  clientState: { client: {} as Record<string, TestClient> },
}));

vi.mock("../../src/state", () => ({ clientState: mocks.clientState }));
vi.mock("../../src/socket/ioEmit", () => ({
  webRtcCallStartEmit: mocks.webRtcCallStartEmit,
  webRtcOfferEmit: mocks.webRtcOfferEmit,
  webRtcAnswerEmit: mocks.webRtcAnswerEmit,
  webRtcIceEmit: mocks.webRtcIceEmit,
  webRtcCallEndEmit: mocks.webRtcCallEndEmit,
}));

import {
  endWebRtcCall,
  endWebRtcCallFromClient,
  endWebRtcCallIfOrigin,
  getActiveWebRtcCall,
  handleWebRtcDisconnect,
  relayWebRtcAnswer,
  relayWebRtcIce,
  relayWebRtcOffer,
  startWebRtcCall,
  WEBRTC_ANSWER_TIMEOUT_MS,
} from "../../src/webRTC/callSession";

const client = (overrides: Partial<TestClient> = {}): TestClient => ({
  snowLeopard: false,
  stream: true,
  ...overrides,
});

const offer = { type: "offer", sdp: "v=0" };
const answer = { type: "answer", sdp: "v=0" };
const candidate = {
  candidate: "candidate:1 1 UDP 1 127.0.0.1 9999 typ host",
  sdpMid: "0",
  sdpMLineIndex: 0,
};

describe("webRTC/callSession", () => {
  beforeEach(() => {
    mocks.webRtcCallStartEmit.mockClear();
    mocks.webRtcOfferEmit.mockClear();
    mocks.webRtcAnswerEmit.mockClear();
    mocks.webRtcIceEmit.mockClear();
    mocks.webRtcCallEndEmit.mockClear();
    mocks.clientState.client = {
      a: client(),
      b: client(),
      c: client(),
      snow: client({ snowLeopard: true }),
      nostream: client({ stream: false }),
    };
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  afterEach(() => {
    endWebRtcCall("test");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("検出端末を offerer、SnowLeopard/noStream を除いたランダム端末を answerer にして開始する", () => {
    startWebRtcCall("a");

    const call = getActiveWebRtcCall();
    expect(call).not.toBeNull();
    expect(call).toEqual({
      callId: expect.any(String),
      offererId: "a",
      answererId: "b",
      origin: "faceDetect",
    });
    expect(mocks.webRtcCallStartEmit).toHaveBeenCalledTimes(2);
    expect(mocks.webRtcCallStartEmit).toHaveBeenCalledWith("a", {
      callId: call!.callId,
      peerId: "b",
      role: "offerer",
      origin: "faceDetect",
    });
    expect(mocks.webRtcCallStartEmit).toHaveBeenCalledWith("b", {
      callId: call!.callId,
      peerId: "a",
      role: "answerer",
      origin: "faceDetect",
    });
  });

  it("ランダム選択は除外後の候補から行う", () => {
    vi.mocked(Math.random).mockReturnValue(0.99);
    startWebRtcCall("a");

    expect(getActiveWebRtcCall()?.answererId).toBe("c");
  });

  it("コマンド由来の通話は origin=command で開始する", () => {
    const call = startWebRtcCall("a", "command");

    expect(call?.origin).toBe("command");
    expect(getActiveWebRtcCall()?.origin).toBe("command");
    expect(mocks.webRtcCallStartEmit).toHaveBeenCalledWith(
      "b",
      expect.objectContaining({ origin: "command" }),
    );
  });

  it("targetId が指定された場合はその端末を answerer にする", () => {
    vi.mocked(Math.random).mockReturnValue(0.99);

    const call = startWebRtcCall("a", "command", "c");

    expect(call?.answererId).toBe("c");
    expect(call?.origin).toBe("command");
  });

  it("自分自身の targetId が指定された場合はランダム選択にする", () => {
    const call = startWebRtcCall("a", "command", "a");

    expect(call?.answererId).toBe("b");
  });

  it("通話不可の targetId が指定された場合は別の相手を選ばない", () => {
    for (const targetId of ["snow", "nostream", "missing"]) {
      expect(startWebRtcCall("a", "command", targetId)).toBeNull();
    }
    expect(getActiveWebRtcCall()).toBeNull();
    expect(mocks.webRtcCallStartEmit).not.toHaveBeenCalled();
  });

  it("相手候補がいない場合は通話を開始しない", () => {
    mocks.clientState.client = {
      a: client(),
      snow: client({ snowLeopard: true }),
      nostream: client({ stream: false }),
    };

    startWebRtcCall("a");

    expect(getActiveWebRtcCall()).toBeNull();
    expect(mocks.webRtcCallStartEmit).not.toHaveBeenCalled();
  });

  it("未登録の検出端末では通話を開始しない", () => {
    startWebRtcCall("missing");

    expect(getActiveWebRtcCall()).toBeNull();
    expect(mocks.webRtcCallStartEmit).not.toHaveBeenCalled();
  });

  it("既存の通話がある場合は replaced で終了してから開始する", () => {
    startWebRtcCall("a");
    const first = getActiveWebRtcCall()!;

    startWebRtcCall("a");

    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledWith("a", {
      callId: first.callId,
      reason: "replaced",
    });
    expect(getActiveWebRtcCall()?.callId).not.toBe(first.callId);
  });

  it("新しい相手がいない場合は既存の通話を維持する", () => {
    startWebRtcCall("a");
    const first = getActiveWebRtcCall()!;

    // answerer だった b を切断済みの状態にする。
    mocks.clientState.client = {
      a: client(),
      snow: client({ snowLeopard: true }),
    };

    expect(startWebRtcCall("a")).toBeNull();
    expect(getActiveWebRtcCall()?.callId).toBe(first.callId);
    expect(mocks.webRtcCallEndEmit).not.toHaveBeenCalled();
  });

  it("answer が返らない場合は timeout で終了する", () => {
    vi.useFakeTimers();
    startWebRtcCall("a");
    const { callId } = getActiveWebRtcCall()!;

    vi.advanceTimersByTime(WEBRTC_ANSWER_TIMEOUT_MS - 1);
    expect(getActiveWebRtcCall()?.callId).toBe(callId);

    vi.advanceTimersByTime(1);
    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledWith("a", {
      callId,
      reason: "timeout",
    });
    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledWith("b", {
      callId,
      reason: "timeout",
    });
    expect(getActiveWebRtcCall()).toBeNull();
  });

  it("answer を中継すると timeout は解除される", () => {
    vi.useFakeTimers();
    startWebRtcCall("a");
    const { callId } = getActiveWebRtcCall()!;

    relayWebRtcOffer("a", callId, "b", offer);
    relayWebRtcAnswer("b", callId, "a", answer);
    vi.advanceTimersByTime(WEBRTC_ANSWER_TIMEOUT_MS);

    expect(mocks.webRtcCallEndEmit).not.toHaveBeenCalled();
    expect(getActiveWebRtcCall()?.callId).toBe(callId);
  });

  it("answer の先着、offer / answer の重複を拒否する", () => {
    startWebRtcCall("a");
    const { callId } = getActiveWebRtcCall()!;

    // offer より前の answer は転送しない。
    relayWebRtcAnswer("b", callId, "a", answer);
    expect(mocks.webRtcAnswerEmit).not.toHaveBeenCalled();

    relayWebRtcOffer("a", callId, "b", offer);
    // 同じ通話で2回目の offer は転送しない。
    relayWebRtcOffer("a", callId, "b", offer);
    expect(mocks.webRtcOfferEmit).toHaveBeenCalledTimes(1);

    relayWebRtcAnswer("b", callId, "a", answer);
    // 同じ通話で2回目の answer は転送しない。
    relayWebRtcAnswer("b", callId, "a", answer);
    expect(mocks.webRtcAnswerEmit).toHaveBeenCalledTimes(1);
  });

  it("offer / answer / ICE を参加者間だけに転送する", () => {
    startWebRtcCall("a");
    const call = getActiveWebRtcCall()!;
    const { callId } = call;

    relayWebRtcOffer("a", callId, "b", offer);
    expect(mocks.webRtcOfferEmit).toHaveBeenCalledWith("b", {
      callId,
      from: "a",
      offer,
    });

    // offerer 以外からの offer、answerer 以外への offer は転送しない。
    relayWebRtcOffer("b", callId, "a", offer);
    relayWebRtcOffer("a", callId, "c", offer);
    expect(mocks.webRtcOfferEmit).toHaveBeenCalledTimes(1);

    relayWebRtcAnswer("b", callId, "a", answer);
    expect(mocks.webRtcAnswerEmit).toHaveBeenCalledWith("a", {
      callId,
      from: "b",
      answer,
    });

    // answerer 以外からの answer は転送しない。
    relayWebRtcAnswer("a", callId, "b", answer);
    expect(mocks.webRtcAnswerEmit).toHaveBeenCalledTimes(1);

    relayWebRtcIce("a", callId, "b", candidate);
    relayWebRtcIce("b", callId, "a", candidate);
    expect(mocks.webRtcIceEmit).toHaveBeenNthCalledWith(1, "b", {
      callId,
      from: "a",
      candidate,
    });
    expect(mocks.webRtcIceEmit).toHaveBeenNthCalledWith(2, "a", {
      callId,
      from: "b",
      candidate,
    });

    // 参加者以外への ICE は転送しない。
    relayWebRtcIce("a", callId, "snow", candidate);
    expect(mocks.webRtcIceEmit).toHaveBeenCalledTimes(2);
  });

  it("未知の callId や非参加者からのシグナリングは無視する", () => {
    startWebRtcCall("a");
    const { callId } = getActiveWebRtcCall()!;

    relayWebRtcOffer("a", "unknown", "b", offer);
    relayWebRtcOffer("snow", callId, "b", offer);
    relayWebRtcAnswer("snow", callId, "a", answer);
    relayWebRtcIce("snow", callId, "a", candidate);

    expect(mocks.webRtcOfferEmit).not.toHaveBeenCalled();
    expect(mocks.webRtcAnswerEmit).not.toHaveBeenCalled();
    expect(mocks.webRtcIceEmit).not.toHaveBeenCalled();
  });

  it("クライアントからの終了要求で両端末へ通知して通話を破棄する", () => {
    startWebRtcCall("a");
    const { callId } = getActiveWebRtcCall()!;

    endWebRtcCallFromClient("b", callId);

    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledTimes(2);
    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledWith("a", {
      callId,
      reason: "hangup",
    });
    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledWith("b", {
      callId,
      reason: "hangup",
    });
    expect(getActiveWebRtcCall()).toBeNull();

    // 終了後の追加要求では通知しない。
    endWebRtcCallFromClient("a", callId);
    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledTimes(2);
  });

  it("参加者の切断で通話を終了する", () => {
    startWebRtcCall("a");
    const { callId } = getActiveWebRtcCall()!;

    handleWebRtcDisconnect("b");

    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledWith("a", {
      callId,
      reason: "peer-disconnected",
    });
    expect(getActiveWebRtcCall()).toBeNull();
  });

  it("無関係なクライアントの切断では通話を終了しない", () => {
    startWebRtcCall("a");

    handleWebRtcDisconnect("snow");

    expect(mocks.webRtcCallEndEmit).not.toHaveBeenCalled();
    expect(getActiveWebRtcCall()).not.toBeNull();
  });

  it("ガード終了時は guard 理由で通話を終了する", () => {
    startWebRtcCall("a");
    const { callId } = getActiveWebRtcCall()!;

    endWebRtcCall("guard");

    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledWith("a", {
      callId,
      reason: "guard",
    });
    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledWith("b", {
      callId,
      reason: "guard",
    });
    expect(getActiveWebRtcCall()).toBeNull();
  });

  it("endWebRtcCallIfOrigin は一致する発生元の通話だけを終了する", () => {
    startWebRtcCall("a", "command");
    const { callId } = getActiveWebRtcCall()!;

    // 顔認識のガード終了ではコマンド通話を終了しない。
    endWebRtcCallIfOrigin("faceDetect", "guard");
    expect(getActiveWebRtcCall()?.callId).toBe(callId);
    expect(mocks.webRtcCallEndEmit).not.toHaveBeenCalled();

    endWebRtcCallIfOrigin("command", "guard");
    expect(mocks.webRtcCallEndEmit).toHaveBeenCalledWith("a", {
      callId,
      reason: "guard",
    });
    expect(getActiveWebRtcCall()).toBeNull();
  });
});
