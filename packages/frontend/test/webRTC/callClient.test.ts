import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WEBRTC_CLIENT_TO_SERVER,
  WEBRTC_SERVER_TO_CLIENT,
} from "../../src/webRTC/events";

const mocks = vi.hoisted(() => {
  const handlers = new Map<string, (data: any) => void>();
  const socket = {
    on: vi.fn((event: string, handler: (data: any) => void) => {
      handlers.set(event, handler);
    }),
    emit: vi.fn(),
  };
  return {
    handlers,
    socket,
    flagState: { mute: false },
    stream: { getTracks: () => [{ kind: "video" }] },
    onMuteChange: vi.fn(),
  };
});

vi.mock("../../src/state", () => ({
  socketState: { socket: mocks.socket },
  streamState: { stream: mocks.stream },
  flagState: mocks.flagState,
}));

vi.mock("../../src/state/muteState", () => ({
  onMuteChange: mocks.onMuteChange,
}));

type CallClientModule = typeof import("../../src/webRTC/callClient");

const pcs: any[] = [];
const offerResolvers: Array<(value: any) => void> = [];

let callClient: CallClientModule;
let video: any;
let endButton: any;
let playButton: any;
let body: any;

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const triggerStart = (data: any): void => {
  mocks.handlers.get(WEBRTC_SERVER_TO_CLIENT.CALL_START)?.(data);
};

const triggerOffer = (data: any): void => {
  mocks.handlers.get(WEBRTC_SERVER_TO_CLIENT.OFFER)?.(data);
};

describe("webRTC/callClient", () => {
  beforeEach(async () => {
    vi.useRealTimers();
    vi.clearAllMocks();
    mocks.handlers.clear();
    pcs.length = 0;
    offerResolvers.length = 0;
    mocks.flagState.mute = false;

    class FakeMediaStream {
      addTrack = vi.fn();
    }

    class FakePeerConnection {
      remoteDescription: any = null;
      localDescription: any = null;
      connectionState = "new";
      iceConnectionState = "new";
      onicecandidate: ((event: any) => void) | null = null;
      ontrack: ((event: any) => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      oniceconnectionstatechange: (() => void) | null = null;
      addTrack = vi.fn();
      addIceCandidate = vi.fn(async (_candidate: any) => {});
      setRemoteDescription = vi.fn(async (_description: any) => {
        this.remoteDescription = {};
      });
      createOffer = vi.fn(
        () =>
          new Promise<any>((resolve) => {
            offerResolvers.push(resolve);
          }),
      );
      createAnswer = vi.fn(async () => ({
        type: "answer",
        sdp: "v=0",
      }));
      setLocalDescription = vi.fn(async (description: any) => {
        this.localDescription = description;
      });
      close = vi.fn(() => {
        this.connectionState = "closed";
      });

      constructor() {
        pcs.push(this);
      }
    }

    video = {
      srcObject: null,
      muted: false,
      play: vi.fn(() => Promise.resolve()),
      classList: { add: vi.fn(), remove: vi.fn() },
    };
    endButton = {
      addEventListener: vi.fn(),
      classList: { add: vi.fn(), remove: vi.fn() },
    };
    playButton = {
      addEventListener: vi.fn(),
      classList: { add: vi.fn(), remove: vi.fn() },
    };
    body = {
      classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
    };

    (globalThis as any).MediaStream = FakeMediaStream;
    (globalThis as any).RTCPeerConnection = FakePeerConnection;
    (globalThis as any).document = {
      body,
      getElementById: vi.fn((id: string) => {
        if (id === "callVideo") return video;
        if (id === "callEndButton") return endButton;
        if (id === "callPlayButton") return playButton;
        return null;
      }),
    };

    vi.resetModules();
    callClient = await import("../../src/webRTC/callClient");
    callClient.initWebRtcCall();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("置換後に古い answer 処理が完了しても新しい通話を終了しない", async () => {
    triggerStart({ callId: "call-a", peerId: "peer-a", role: "answerer" });
    const pcA = pcs[0];

    let resolveRemoteDescription: (() => void) | null = null;
    pcA.setRemoteDescription = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRemoteDescription = resolve;
        }),
    );

    triggerOffer({
      callId: "call-a",
      from: "peer-a",
      offer: { type: "offer", sdp: "v=0" },
    });
    expect(pcA.setRemoteDescription).toHaveBeenCalledTimes(1);

    // 通話 A を置換して B を開始する。この時点で pcA は close される。
    triggerStart({ callId: "call-b", peerId: "peer-b", role: "answerer" });
    const pcB = pcs[1];
    expect(pcA.close).toHaveBeenCalledTimes(1);

    resolveRemoteDescription?.();
    await flushMicrotasks();

    // 古い処理は createAnswer を呼ばず、B の終了要求も送らない。
    expect(pcB.createAnswer).not.toHaveBeenCalled();
    expect(mocks.socket.emit).not.toHaveBeenCalledWith(
      WEBRTC_CLIENT_TO_SERVER.CALL_END,
      expect.objectContaining({ callId: "call-b" }),
    );
  });

  it("置換後に古い offer 作成が完了しても新しい通話へ offer を送らない", async () => {
    triggerStart({ callId: "call-a", peerId: "peer-a", role: "offerer" });
    const pcA = pcs[0];

    triggerStart({ callId: "call-b", peerId: "peer-b", role: "answerer" });
    expect(pcA.close).toHaveBeenCalledTimes(1);

    offerResolvers[0]?.({ type: "offer", sdp: "v=0" });
    await flushMicrotasks();

    expect(mocks.socket.emit).not.toHaveBeenCalledWith(
      WEBRTC_CLIENT_TO_SERVER.OFFER,
      expect.objectContaining({ callId: "call-b" }),
    );
    expect(mocks.socket.emit).not.toHaveBeenCalledWith(
      WEBRTC_CLIENT_TO_SERVER.CALL_END,
      expect.objectContaining({ callId: "call-b" }),
    );
  });

  it("disconnected が猶予時間続くと終了要求を送る", () => {
    vi.useFakeTimers();
    triggerStart({ callId: "call-a", peerId: "peer-a", role: "answerer" });
    const pcA = pcs[0];

    pcA.connectionState = "disconnected";
    pcA.onconnectionstatechange?.();

    vi.advanceTimersByTime(4_999);
    expect(mocks.socket.emit).not.toHaveBeenCalledWith(
      WEBRTC_CLIENT_TO_SERVER.CALL_END,
      expect.anything(),
    );

    vi.advanceTimersByTime(1);
    expect(mocks.socket.emit).toHaveBeenCalledWith(
      WEBRTC_CLIENT_TO_SERVER.CALL_END,
      { callId: "call-a", to: "peer-a" },
    );
  });

  it("disconnected 後でも connected に戻れば終了しない", () => {
    vi.useFakeTimers();
    triggerStart({ callId: "call-a", peerId: "peer-a", role: "answerer" });
    const pcA = pcs[0];

    pcA.connectionState = "disconnected";
    pcA.onconnectionstatechange?.();
    vi.advanceTimersByTime(4_000);

    pcA.connectionState = "connected";
    pcA.onconnectionstatechange?.();
    vi.advanceTimersByTime(10_000);

    expect(mocks.socket.emit).not.toHaveBeenCalledWith(
      WEBRTC_CLIENT_TO_SERVER.CALL_END,
      expect.anything(),
    );
  });

  it("RTCPeerConnection の生成に失敗したら終了要求を送る", async () => {
    (globalThis as any).RTCPeerConnection = class {
      constructor() {
        throw new Error("peer connection unavailable");
      }
    };

    triggerStart({ callId: "call-a", peerId: "peer-a", role: "answerer" });
    await flushMicrotasks();

    expect(mocks.socket.emit).toHaveBeenCalledWith(
      WEBRTC_CLIENT_TO_SERVER.CALL_END,
      { callId: "call-a", to: "peer-a" },
    );
  });

  it("自動再生に失敗したら再生ボタンを表示し、クリックで再試行する", async () => {
    video.play = vi
      .fn()
      .mockRejectedValueOnce(new Error("blocked"))
      .mockResolvedValueOnce(undefined);

    triggerStart({ callId: "call-a", peerId: "peer-a", role: "answerer" });
    const pcA = pcs[0];

    pcA.ontrack?.({ track: { kind: "video" } });
    await flushMicrotasks();

    expect(video.srcObject).not.toBeNull();
    expect(playButton.classList.add).toHaveBeenCalledWith("active");

    const clickHandler = playButton.addEventListener.mock.calls.find(
      ([event]: [string, unknown]) => event === "click",
    )?.[1] as ((event: any) => void) | undefined;
    expect(clickHandler).toBeDefined();

    clickHandler?.({ stopPropagation: vi.fn() });
    await flushMicrotasks();

    expect(video.play).toHaveBeenCalledTimes(2);
    expect(playButton.classList.remove).toHaveBeenCalledWith("active");
  });

  it("通話開始で終了ボタンを表示し、終了で隠す", () => {
    triggerStart({ callId: "call-a", peerId: "peer-a", role: "answerer" });
    expect(body.classList.toggle).toHaveBeenCalledWith("call-active", true);

    mocks.handlers.get(WEBRTC_SERVER_TO_CLIENT.CALL_END)?.({
      callId: "call-a",
      reason: "server-ended",
    });
    expect(body.classList.toggle).toHaveBeenCalledWith("call-active", false);
  });

  it("initWebRtcCall を複数回呼んでもハンドラとボタンリスナーを重複登録しない", () => {
    const onCalls = mocks.socket.on.mock.calls.length;
    callClient.initWebRtcCall();

    expect(mocks.socket.on).toHaveBeenCalledTimes(onCalls);
    expect(endButton.addEventListener).toHaveBeenCalledTimes(1);
  });
});
