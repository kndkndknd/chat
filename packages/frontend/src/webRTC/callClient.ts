// happy 表情時の 1 対 1 WebRTC 通話（クライアント側）。
//
// サーバは offer / answer / ICE を転送するだけで、メディアは端末間の P2P。
// TURN / STUN は使わない（同一 LAN 前提）。通話はサーバの 60 秒ガード終了時に
// webRtcCallEndFromServer で終了する。
//
// 映像は #callVideo を全画面オーバーレイとして表示する。音声はグローバル
// ミュート（flagState.mute）に追従する。

import { flagState, socketState, streamState } from "../state";
import { onMuteChange } from "../state/muteState";

type WebRtcRole = "offerer" | "answerer";

type CallStart = {
  callId: string;
  peerId: string;
  role: WebRtcRole;
};

type Sdp = {
  type: RTCSdpType;
  sdp?: string;
};

type OfferSignal = {
  callId: string;
  from: string;
  offer: Sdp;
};

type AnswerSignal = {
  callId: string;
  from: string;
  answer: Sdp;
};

type IceSignal = {
  callId: string;
  from: string;
  candidate: RTCIceCandidateInit;
};

type CallEnd = {
  callId: string;
  reason: string;
};

function log(message: string): void {
  console.log("[webRtcCall]", message);
}

let started = false;
let pc: RTCPeerConnection | null = null;
let callId: string | null = null;
let peerId: string | null = null;
let role: WebRtcRole | null = null;
let pendingCandidates: RTCIceCandidateInit[] = [];
let remoteStream: MediaStream | null = null;
let remoteVideo: HTMLVideoElement | null = null;

const getRemoteVideo = (): HTMLVideoElement | null => {
  if (!remoteVideo) {
    remoteVideo = document.getElementById("callVideo") as HTMLVideoElement | null;
  }
  return remoteVideo;
};

const emit = (event: string, data: unknown): void => {
  socketState.socket?.emit(event, data);
};

const toSdp = (description: RTCSessionDescriptionInit): Sdp => ({
  type: description.type,
  sdp: description.sdp,
});

const teardown = (reason?: string): void => {
  if (pc) {
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.onconnectionstatechange = null;
    pc.close();
  }
  pc = null;
  callId = null;
  peerId = null;
  role = null;
  pendingCandidates = [];
  remoteStream = null;

  const video = getRemoteVideo();
  if (video) {
    video.srcObject = null;
    video.classList.remove("active");
  }
  if (reason) log(`ended: ${reason}`);
};

const hangup = (reason: string): void => {
  const currentCallId = callId;
  const currentPeerId = peerId;
  if (currentCallId && currentPeerId) {
    emit("webRtcCallEndFromClient", {
      callId: currentCallId,
      to: currentPeerId,
    });
  }
  teardown(reason);
};

const showOverlay = (): void => {
  const video = getRemoteVideo();
  if (!video) {
    console.warn("[webRtcCall] #callVideo not found");
    return;
  }
  video.classList.add("active");
  video.muted = flagState.mute;
};

const attachRemoteStream = (): void => {
  const video = getRemoteVideo();
  if (!video || !remoteStream) return;
  showOverlay();
  video.srcObject = remoteStream;
  video.muted = flagState.mute;
  video.play().catch((error) => {
    console.warn("[webRtcCall] remote video play failed:", error);
  });
};

const flushCandidates = async (): Promise<void> => {
  if (!pc || !pc.remoteDescription) return;
  const queued = pendingCandidates;
  pendingCandidates = [];
  for (const candidate of queued) {
    try {
      await pc.addIceCandidate(candidate);
    } catch (error) {
      console.warn("[webRtcCall] addIceCandidate failed:", error);
    }
  }
};

const onRemoteIce = async (data: IceSignal): Promise<void> => {
  if (!pc || !callId || data.callId !== callId) return;
  if (!pc.remoteDescription) {
    pendingCandidates.push(data.candidate);
    return;
  }
  try {
    await pc.addIceCandidate(data.candidate);
  } catch (error) {
    console.warn("[webRtcCall] addIceCandidate failed:", error);
  }
};

const onCreateAnswer = async (data: OfferSignal): Promise<void> => {
  if (!pc || !callId || data.callId !== callId) return;
  if (role !== "answerer") {
    console.warn("[webRtcCall] unexpected offer for role:", role);
    return;
  }
  try {
    await pc.setRemoteDescription(data.offer);
    await flushCandidates();
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    if (peerId) {
      emit("webRtcAnswerFromClient", {
        callId,
        to: peerId,
        answer: toSdp(answer),
      });
    }
  } catch (error) {
    console.warn("[webRtcCall] failed to answer:", error);
    hangup("answer-failed");
  }
};

const onAnswer = async (data: AnswerSignal): Promise<void> => {
  if (!pc || !callId || data.callId !== callId) return;
  if (role !== "offerer") {
    console.warn("[webRtcCall] unexpected answer for role:", role);
    return;
  }
  try {
    await pc.setRemoteDescription(data.answer);
    await flushCandidates();
  } catch (error) {
    console.warn("[webRtcCall] failed to apply answer:", error);
    hangup("answer-failed");
  }
};

const startCall = async (data: CallStart): Promise<void> => {
  if (
    !data ||
    typeof data.callId !== "string" ||
    typeof data.peerId !== "string" ||
    (data.role !== "offerer" && data.role !== "answerer")
  ) {
    console.warn("[webRtcCall] invalid call start:", data);
    return;
  }
  if (callId === data.callId && pc) return;

  // 前の通話が残っている場合は閉じる (サーバ側で終了済みの想定)。
  teardown();
  callId = data.callId;
  peerId = data.peerId;
  role = data.role;
  pendingCandidates = [];
  remoteStream = new MediaStream();

  const localStream = streamState.stream;
  if (!localStream) {
    console.warn("[webRtcCall] local stream is not ready");
    hangup("no-local-stream");
    return;
  }
  if (typeof RTCPeerConnection === "undefined") {
    console.warn("[webRtcCall] RTCPeerConnection is not supported");
    hangup("unsupported");
    return;
  }

  const connection = new RTCPeerConnection({ iceServers: [] });
  pc = connection;

  localStream.getTracks().forEach((track) => {
    connection.addTrack(track, localStream);
  });

  connection.onicecandidate = ({ candidate }) => {
    if (!candidate || pc !== connection || !callId || !peerId) return;
    emit("webRtcIceFromClient", {
      callId,
      to: peerId,
      candidate: candidate.toJSON(),
    });
  };

  connection.ontrack = (event) => {
    if (pc !== connection) return;
    if (!remoteStream) remoteStream = new MediaStream();
    remoteStream.addTrack(event.track);
    attachRemoteStream();
    log(`remote track: ${event.track.kind}`);
  };

  connection.onconnectionstatechange = () => {
    if (pc !== connection) return;
    const state = connection.connectionState;
    log(`connection state: ${state}`);
    if (state === "failed") {
      hangup("connection-failed");
    }
  };

  log(`start as ${role} (peer: ${peerId})`);

  if (role === "offerer") {
    try {
      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
      emit("webRtcOfferFromClient", {
        callId,
        to: peerId,
        offer: toSdp(offer),
      });
    } catch (error) {
      console.warn("[webRtcCall] failed to create offer:", error);
      hangup("offer-failed");
    }
  }
};

const onCallEnd = (data: CallEnd): void => {
  if (!data || typeof data.callId !== "string") return;
  if (callId !== data.callId) return;
  teardown(data.reason ?? "server-ended");
};

// socket() から一度だけ呼ぶ。WS 再接続後も同じハンドラを使い続ける。
export const initWebRtcCall = (): void => {
  if (started) return;
  started = true;

  const socket = socketState.socket;
  if (!socket) {
    console.warn("[webRtcCall] socket is not ready");
    return;
  }

  socket.on("webRtcCallStartFromServer", (data) => {
    void startCall(data as CallStart);
  });
  socket.on("webRtcOfferFromServer", (data) => {
    void onCreateAnswer(data as OfferSignal);
  });
  socket.on("webRtcAnswerFromServer", (data) => {
    void onAnswer(data as AnswerSignal);
  });
  socket.on("webRtcIceFromServer", (data) => {
    void onRemoteIce(data as IceSignal);
  });
  socket.on("webRtcCallEndFromServer", (data) => {
    onCallEnd(data as CallEnd);
  });
  socket.on("disconnect", () => {
    teardown("socket-disconnected");
  });

  onMuteChange((muted) => {
    const video = getRemoteVideo();
    if (video && video.srcObject) {
      video.muted = muted;
    }
  });
};
