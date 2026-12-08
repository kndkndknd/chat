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
const bodyChildren: any[] = [];

let callClient: CallClientModule;
let video: any;

const findButton = (label: string): any => {
  const stack = [...bodyChildren];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node.tagName === "button" && node.textContent === label) return node;
    if (Array.isArray(node.children)) stack.push(...node.children);
  }
  return undefined;
};

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const triggerStart = (data: any): void => {
  // 個別テストで指定されない限り、従来どおり顔認識由来の自動応答として扱う。
  mocks.handlers.get(WEBRTC_SERVER_TO_CLIENT.CALL_START)?.({
    origin: "faceDetect",
    ...data,
  });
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
    bodyChildren.length = 0;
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

    const createElement = (tagName: string) => {
      const element: any = {
        tagName,
        id: "",
        type: "",
        textContent: "",
        style: { cssText: "" },
        children: [] as any[],
        onclick: null,
        appendChild(child: any) {
          this.children.push(child);
          return child;
        },
        remove() {
          const index = bodyChildren.indexOf(element);
          if (index >= 0) bodyChildren.splice(index, 1);
        },
      };
      return element;
    };
    const body = {
      appendChild: vi.fn((child: any) => {
        bodyChildren.push(child);
        return child;
      }),
    };

    (globalThis as any).MediaStream = FakeMediaStream;
    (globalThis as any).RTCPeerConnection = FakePeerConnection;
    (globalThis as any).document = {
      body,
      createElement: vi.fn(createElement),
      getElementById: vi.fn((id: string) => {
        if (id === "callVideo") return video;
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

  it("自動再生に失敗しても通話状態を維持し、警告をログする", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    video.play = vi.fn().mockRejectedValueOnce(new Error("blocked"));

    triggerStart({ callId: "call-a", peerId: "peer-a", role: "answerer" });
    const pcA = pcs[0];

    pcA.ontrack?.({ track: { kind: "video" } });
    await flushMicrotasks();

    expect(video.srcObject).not.toBeNull();
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      "[webRtcCall] remote video play failed:",
      expect.any(Error),
    );
    warn.mockRestore();
  });

  it("通話終了で映像をクリアする", () => {
    triggerStart({ callId: "call-a", peerId: "peer-a", role: "answerer" });
    const pcA = pcs[0];

    pcA.ontrack?.({ track: { kind: "video" } });
    expect(video.srcObject).not.toBeNull();

    mocks.handlers.get(WEBRTC_SERVER_TO_CLIENT.CALL_END)?.({
      callId: "call-a",
      reason: "server-ended",
    });

    expect(video.srcObject).toBeNull();
    expect(video.classList.remove).toHaveBeenCalledWith("active");
  });

  it("command 由来の answerer は承諾まで PC を作らず、承諾後に answer を送る", async () => {
    triggerStart({
      callId: "call-c",
      peerId: "peer-c",
      role: "answerer",
      origin: "command",
    });

    // 承諾前は PC もローカルトラックも作らない。
    expect(pcs.length).toBe(0);
    expect(findButton("ACCEPT")).toBeDefined();

    triggerOffer({
      callId: "call-c",
      from: "peer-c",
      offer: { type: "offer", sdp: "v=0" },
    });
    await flushMicrotasks();
    expect(pcs.length).toBe(0);

    findButton("ACCEPT")?.onclick?.();
    await flushMicrotasks();

    expect(pcs.length).toBe(1);
    expect(pcs[0].addTrack).toHaveBeenCalled();
    expect(pcs[0].setRemoteDescription).toHaveBeenCalledWith({
      type: "offer",
      sdp: "v=0",
    });
    expect(mocks.socket.emit).toHaveBeenCalledWith(
      WEBRTC_CLIENT_TO_SERVER.ANSWER,
      expect.objectContaining({ callId: "call-c", to: "peer-c" }),
    );
    expect(findButton("ACCEPT")).toBeUndefined();
  });

  it("command 由来の answerer が拒否すると終了要求を送り、PC を作らない", () => {
    triggerStart({
      callId: "call-c",
      peerId: "peer-c",
      role: "answerer",
      origin: "command",
    });

    findButton("REJECT")?.onclick?.();

    expect(pcs.length).toBe(0);
    expect(mocks.socket.emit).toHaveBeenCalledWith(
      WEBRTC_CLIENT_TO_SERVER.CALL_END,
      { callId: "call-c", to: "peer-c" },
    );
    expect(findButton("REJECT")).toBeUndefined();
  });

  it("origin が無い call start は安全側で command 扱いにする", () => {
    triggerStart({
      callId: "call-c",
      peerId: "peer-c",
      role: "answerer",
      origin: undefined,
    });

    expect(pcs.length).toBe(0);
    expect(findButton("ACCEPT")).toBeDefined();
  });

  it("initWebRtcCall を複数回呼んでもハンドラを重複登録しない", () => {
    const onCalls = mocks.socket.on.mock.calls.length;
    callClient.initWebRtcCall();

    expect(mocks.socket.on).toHaveBeenCalledTimes(onCalls);
    expect(mocks.onMuteChange).toHaveBeenCalledTimes(1);
  });
});
