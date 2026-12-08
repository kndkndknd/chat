// happy 表情時の 1 対 1 WebRTC 通話（クライアント側）。
//
// サーバは offer / answer / ICE を転送するだけで、メディアは端末間の P2P。
// TURN / STUN は使わない（同一 LAN 前提）。通話はサーバの 20 秒ガード終了時に
// webRtcCallEndFromServer で終了する。
//
// 映像は #callVideo をキャンバス群の最背面に敷く。音声はグローバル
// ミュート（flagState.mute）に追従する。自動再生が拒否された場合は
// 警告をログするだけで、通話状態は維持する。
//
// 非同期処理（createOffer / setRemoteDescription など）の途中で通話が
// 置換・終了されることがあるため、await の後は必ず接続と callId を
// 再検証する。古い処理が新しい通話を hangup しないようにするため。

import type {
  webRtcAnswerSignalType,
  webRtcCallEndType,
  webRtcCallStartType,
  webRtcClientToServerEventType,
  webRtcIceSignalType,
  webRtcOfferSignalType,
  webRtcRoleType,
  webRtcSdpType,
} from "../../../../types";
import { flagState, socketState, streamState } from "../state";
import { onMuteChange } from "../state/muteState";
import { onNightModeChange } from "../nightAudio";
import { WEBRTC_CLIENT_TO_SERVER, WEBRTC_SERVER_TO_CLIENT } from "./events";

type WebRtcRole = webRtcRoleType;
type CallStart = webRtcCallStartType;
type Sdp = webRtcSdpType;
type OfferSignal = webRtcOfferSignalType;
type AnswerSignal = webRtcAnswerSignalType;
type IceSignal = webRtcIceSignalType;
type CallEnd = webRtcCallEndType;

const DISCONNECT_GRACE_MS = 5_000;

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
let disconnectTimer: ReturnType<typeof setTimeout> | null = null;

// command 由来の通話は、answerer が承諾するまで RTCPeerConnection を作らない。
// offer / ICE candidate は承諾までここに保持する。
type PendingAnswer = {
  start: CallStart;
  offer: OfferSignal | null;
  candidates: RTCIceCandidateInit[];
};
let pendingAnswer: PendingAnswer | null = null;
let incomingCallPrompt: HTMLDivElement | null = null;

const getRemoteVideo = (): HTMLVideoElement | null => {
  if (typeof document === "undefined") return null;
  if (!remoteVideo) {
    remoteVideo = document.getElementById("callVideo") as HTMLVideoElement | null;
  }
  return remoteVideo;
};

const emit = (event: webRtcClientToServerEventType, data: unknown): void => {
  socketState.socket?.emit(event, data);
};

const toSdp = (description: RTCSessionDescriptionInit): Sdp => ({
  type: description.type,
  sdp: description.sdp,
});

const clearDisconnectTimer = (): void => {
  if (disconnectTimer === null) return;
  clearTimeout(disconnectTimer);
  disconnectTimer = null;
};

const hideIncomingCallPrompt = (): void => {
  if (incomingCallPrompt === null) return;
  incomingCallPrompt.remove();
  incomingCallPrompt = null;
};

const clearPendingAnswer = (): void => {
  pendingAnswer = null;
  hideIncomingCallPrompt();
};

const isCurrentCall = (
  connection: RTCPeerConnection,
  activeCallId: string,
): boolean => pc === connection && callId === activeCallId;

const teardown = (reason?: string): void => {
  clearDisconnectTimer();
  clearPendingAnswer();
  if (pc) {
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.onconnectionstatechange = null;
    pc.oniceconnectionstatechange = null;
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
    emit(WEBRTC_CLIENT_TO_SERVER.CALL_END, {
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
  video.muted = flagState.mute || flagState.nightMode;
};

const playRemoteVideo = (): void => {
  const video = getRemoteVideo();
  if (!video) return;
  try {
    const result = video.play();
    if (result && typeof result.catch === "function") {
      result.catch((error) => {
        console.warn("[webRtcCall] remote video play failed:", error);
      });
    }
  } catch (error) {
    console.warn("[webRtcCall] remote video play failed:", error);
  }
};

const attachRemoteStream = (): void => {
  const video = getRemoteVideo();
  if (!video || !remoteStream) return;
  showOverlay();
  video.srcObject = remoteStream;
  video.muted = flagState.mute || flagState.nightMode;
  playRemoteVideo();
};

// remote description 設定前の ICE candidate を流し込む。
// 古い接続に紐づく candidate が新しい通話へ混入しないよう、
// 呼び出し元から接続を受け取り、途中で置換されていたら中断する。
const flushCandidates = async (connection: RTCPeerConnection): Promise<void> => {
  if (!connection.remoteDescription) return;
  const queued = pendingCandidates;
  pendingCandidates = [];
  for (const candidate of queued) {
    if (pc !== connection) return;
    try {
      await connection.addIceCandidate(candidate);
    } catch (error) {
      console.warn("[webRtcCall] addIceCandidate failed:", error);
    }
  }
};

const onRemoteIce = async (data: IceSignal): Promise<void> => {
  const connection = pc;
  const activeCallId = callId;
  if (!activeCallId || data.callId !== activeCallId) return;
  if (!connection) {
    // 承認待ちの answerer は、承諾後に RTCPeerConnection へ流す。
    if (pendingAnswer?.start.callId === activeCallId) {
      pendingAnswer.candidates.push(data.candidate);
    }
    return;
  }
  if (!connection.remoteDescription) {
    pendingCandidates.push(data.candidate);
    return;
  }
  try {
    await connection.addIceCandidate(data.candidate);
  } catch (error) {
    console.warn("[webRtcCall] addIceCandidate failed:", error);
  }
};

const onCreateAnswer = async (data: OfferSignal): Promise<void> => {
  const connection = pc;
  const activeCallId = callId;
  if (!activeCallId || data.callId !== activeCallId) return;
  if (!connection) {
    // 承認待ちの answerer は、承諾後に offer を適用する。
    if (pendingAnswer?.start.callId === activeCallId) {
      pendingAnswer.offer = data;
    }
    return;
  }
  if (role !== "answerer") {
    console.warn("[webRtcCall] unexpected offer for role:", role);
    return;
  }
  try {
    await connection.setRemoteDescription(data.offer);
    if (!isCurrentCall(connection, activeCallId)) return;
    await flushCandidates(connection);
    if (!isCurrentCall(connection, activeCallId)) return;
    const answer = await connection.createAnswer();
    if (!isCurrentCall(connection, activeCallId)) return;
    await connection.setLocalDescription(answer);
    if (!isCurrentCall(connection, activeCallId)) return;
    const activePeerId = peerId;
    if (activePeerId) {
      emit(WEBRTC_CLIENT_TO_SERVER.ANSWER, {
        callId: activeCallId,
        to: activePeerId,
        answer: toSdp(connection.localDescription ?? answer),
      });
    }
  } catch (error) {
    if (!isCurrentCall(connection, activeCallId)) return;
    console.warn("[webRtcCall] failed to answer:", error);
    hangup("answer-failed");
  }
};

const onAnswer = async (data: AnswerSignal): Promise<void> => {
  const connection = pc;
  const activeCallId = callId;
  if (!connection || !activeCallId || data.callId !== activeCallId) return;
  if (role !== "offerer") {
    console.warn("[webRtcCall] unexpected answer for role:", role);
    return;
  }
  try {
    await connection.setRemoteDescription(data.answer);
    if (!isCurrentCall(connection, activeCallId)) return;
    await flushCandidates(connection);
  } catch (error) {
    if (!isCurrentCall(connection, activeCallId)) return;
    console.warn("[webRtcCall] failed to apply answer:", error);
    hangup("answer-failed");
  }
};

const scheduleDisconnectHangup = (connection: RTCPeerConnection): void => {
  clearDisconnectTimer();
  disconnectTimer = setTimeout(() => {
    disconnectTimer = null;
    if (pc !== connection) return;
    if (connection.connectionState !== "disconnected") return;
    hangup("connection-disconnected");
  }, DISCONNECT_GRACE_MS);
};

const beginCall = async (
  data: CallStart,
  queued?: { offer: OfferSignal | null; candidates: RTCIceCandidateInit[] },
): Promise<void> => {
  if (callId === data.callId && pc) return;

  // 前の通話が残っている場合は閉じる (サーバ側で終了済みの想定)。
  teardown();
  callId = data.callId;
  peerId = data.peerId;
  role = data.role;
  pendingCandidates = queued?.candidates.slice() ?? [];
  remoteStream = null;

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

  const activeCallId = data.callId;
  const activePeerId = data.peerId;
  const assignedRole = data.role;

  let connection: RTCPeerConnection;
  try {
    remoteStream = new MediaStream();
    connection = new RTCPeerConnection({ iceServers: [] });
    pc = connection;

    localStream.getTracks().forEach((track) => {
      connection.addTrack(track, localStream);
    });

    connection.onicecandidate = ({ candidate }) => {
      if (!candidate || pc !== connection || callId !== activeCallId) return;
      emit(WEBRTC_CLIENT_TO_SERVER.ICE, {
        callId: activeCallId,
        to: activePeerId,
        candidate: candidate.toJSON(),
      });
    };

    connection.ontrack = (event) => {
      if (pc !== connection || callId !== activeCallId) return;
      if (!remoteStream) remoteStream = new MediaStream();
      remoteStream.addTrack(event.track);
      attachRemoteStream();
      log(`remote track: ${event.track.kind}`);
    };

    connection.onconnectionstatechange = () => {
      if (pc !== connection || callId !== activeCallId) return;
      const state = connection.connectionState;
      log(`connection state: ${state}`);
      if (state === "failed" || state === "closed") {
        clearDisconnectTimer();
        hangup("connection-failed");
        return;
      }
      if (state === "disconnected") {
        scheduleDisconnectHangup(connection);
        return;
      }
      if (state === "connected") {
        clearDisconnectTimer();
      }
    };

    connection.oniceconnectionstatechange = () => {
      if (pc !== connection || callId !== activeCallId) return;
      if (connection.iceConnectionState === "failed") {
        clearDisconnectTimer();
        hangup("ice-failed");
      }
    };
  } catch (error) {
    console.warn("[webRtcCall] failed to set up peer connection:", error);
    hangup("setup-failed");
    return;
  }

  log(`start as ${assignedRole} (peer: ${activePeerId})`);

  // 承認待ちの間に届いていた offer を、PC 作成後に適用する。
  if (assignedRole === "answerer" && queued?.offer) {
    await onCreateAnswer(queued.offer);
    return;
  }

  if (assignedRole === "offerer") {
    try {
      const offer = await connection.createOffer();
      if (!isCurrentCall(connection, activeCallId)) return;
      await connection.setLocalDescription(offer);
      if (!isCurrentCall(connection, activeCallId)) return;
      emit(WEBRTC_CLIENT_TO_SERVER.OFFER, {
        callId: activeCallId,
        to: activePeerId,
        offer: toSdp(connection.localDescription ?? offer),
      });
    } catch (error) {
      if (!isCurrentCall(connection, activeCallId)) return;
      console.warn("[webRtcCall] failed to create offer:", error);
      hangup("offer-failed");
    }
  }
};

const acceptIncomingCall = (callIdToAccept: string): void => {
  const pending = pendingAnswer;
  if (!pending || pending.start.callId !== callIdToAccept) return;
  const queued = {
    offer: pending.offer,
    candidates: pending.candidates.slice(),
  };
  clearPendingAnswer();
  void beginCall(pending.start, queued).catch((error) => {
    console.warn("[webRtcCall] failed to accept call:", error);
  });
};

const rejectIncomingCall = (callIdToReject: string): void => {
  const pending = pendingAnswer;
  if (!pending || pending.start.callId !== callIdToReject) return;
  hangup("rejected");
};

const showIncomingCallPrompt = (data: CallStart): boolean => {
  if (typeof document === "undefined" || !document.body) return false;

  hideIncomingCallPrompt();

  const overlay = document.createElement("div");
  overlay.id = "incomingCallPrompt";
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:999998;background:rgba(0,0,0,0.82);" +
    "color:#fff;display:flex;flex-direction:column;align-items:center;" +
    "justify-content:center;gap:24px;font-family:sans-serif;text-align:center;";

  const title = document.createElement("div");
  title.textContent = "WEBRTC CALL";
  title.style.cssText = "font-size:28px;font-weight:700;letter-spacing:0.08em;";

  const peer = document.createElement("div");
  peer.textContent = `FROM ${data.peerId}`;
  peer.style.cssText = "font-size:14px;opacity:0.8;";

  const buttonRow = document.createElement("div");
  buttonRow.style.cssText = "display:flex;gap:20px;";

  const accept = document.createElement("button");
  accept.type = "button";
  accept.textContent = "ACCEPT";
  accept.style.cssText =
    "min-width:120px;padding:14px 22px;border:0;border-radius:6px;" +
    "background:#2f9e44;color:#fff;font-size:16px;font-weight:700;cursor:pointer;";
  accept.onclick = () => acceptIncomingCall(data.callId);

  const reject = document.createElement("button");
  reject.type = "button";
  reject.textContent = "REJECT";
  reject.style.cssText =
    "min-width:120px;padding:14px 22px;border:0;border-radius:6px;" +
    "background:#c92a2a;color:#fff;font-size:16px;font-weight:700;cursor:pointer;";
  reject.onclick = () => rejectIncomingCall(data.callId);

  buttonRow.appendChild(accept);
  buttonRow.appendChild(reject);
  overlay.appendChild(title);
  overlay.appendChild(peer);
  overlay.appendChild(buttonRow);
  document.body.appendChild(overlay);
  incomingCallPrompt = overlay;
  return true;
};

const startCall = (data: CallStart): void => {
  if (
    !data ||
    typeof data.callId !== "string" ||
    typeof data.peerId !== "string" ||
    (data.role !== "offerer" && data.role !== "answerer")
  ) {
    console.warn("[webRtcCall] invalid call start:", data);
    return;
  }

  // origin が無い旧サーバーからの通話は、安全側に倒して command 扱いにする。
  const origin: CallStart["origin"] =
    data.origin === "faceDetect" ? "faceDetect" : "command";
  const start: CallStart = { ...data, origin };

  if (start.role === "answerer" && origin === "command") {
    // 前の通話を閉じたうえで、承諾待ちにする。この時点では PC も
    // ローカルトラックも作成しない。
    teardown();
    callId = start.callId;
    peerId = start.peerId;
    role = start.role;
    pendingCandidates = [];
    pendingAnswer = { start, offer: null, candidates: [] };
    if (!showIncomingCallPrompt(start)) {
      pendingAnswer = null;
      hangup("approval-unavailable");
    }
    return;
  }

  void beginCall(start).catch((error) => {
    console.warn("[webRtcCall] failed to start call:", error);
  });
};

const onCallEnd = (data: CallEnd): void => {
  if (!data || typeof data.callId !== "string") return;
  if (pendingAnswer?.start.callId === data.callId) {
    clearPendingAnswer();
  }
  if (callId !== data.callId) return;
  teardown(data.reason ?? "server-ended");
};

// socket() から一度だけ呼ぶ。WS 再接続後も同じハンドラを使い続ける。
export const initWebRtcCall = (): void => {
  if (started) return;

  const socket = socketState.socket;
  if (!socket) {
    console.warn("[webRtcCall] socket is not ready");
    return;
  }
  started = true;

  socket.on(WEBRTC_SERVER_TO_CLIENT.CALL_START, (data) => {
    void startCall(data as CallStart);
  });
  socket.on(WEBRTC_SERVER_TO_CLIENT.OFFER, (data) => {
    void onCreateAnswer(data as OfferSignal);
  });
  socket.on(WEBRTC_SERVER_TO_CLIENT.ANSWER, (data) => {
    void onAnswer(data as AnswerSignal);
  });
  socket.on(WEBRTC_SERVER_TO_CLIENT.ICE, (data) => {
    void onRemoteIce(data as IceSignal);
  });
  socket.on(WEBRTC_SERVER_TO_CLIENT.CALL_END, (data) => {
    onCallEnd(data as CallEnd);
  });
  socket.on("disconnect", () => {
    teardown("socket-disconnected");
  });

  onMuteChange((muted) => {
    const video = getRemoteVideo();
    if (video && video.srcObject) {
      video.muted = muted || flagState.nightMode;
    }
  });

  onNightModeChange((active) => {
    const video = getRemoteVideo();
    if (video && video.srcObject) {
      video.muted = flagState.mute || active;
    }
  });
};
