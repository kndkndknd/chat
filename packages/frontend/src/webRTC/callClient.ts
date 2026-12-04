// happy 表情時の 1 対 1 WebRTC 通話（クライアント側）。
//
// サーバは offer / answer / ICE を転送するだけで、メディアは端末間の P2P。
// TURN / STUN は使わない（同一 LAN 前提）。通話はサーバの 60 秒ガード終了時に
// webRtcCallEndFromServer で終了する。
//
// 映像は #callVideo を全画面オーバーレイとして表示する。音声はグローバル
// ミュート（flagState.mute）に追従する。自動再生が拒否された場合は
// #callPlayButton を表示し、ユーザー操作で再生を再試行する。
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
let endButton: HTMLButtonElement | null = null;
let playButton: HTMLButtonElement | null = null;
let disconnectTimer: ReturnType<typeof setTimeout> | null = null;

const getRemoteVideo = (): HTMLVideoElement | null => {
  if (typeof document === "undefined") return null;
  if (!remoteVideo) {
    remoteVideo = document.getElementById("callVideo") as HTMLVideoElement | null;
  }
  return remoteVideo;
};

const getEndButton = (): HTMLButtonElement | null => {
  if (typeof document === "undefined") return null;
  if (!endButton) {
    endButton = document.getElementById("callEndButton") as HTMLButtonElement | null;
  }
  return endButton;
};

const getPlayButton = (): HTMLButtonElement | null => {
  if (typeof document === "undefined") return null;
  if (!playButton) {
    playButton = document.getElementById("callPlayButton") as HTMLButtonElement | null;
  }
  return playButton;
};

const setCallControlsVisible = (visible: boolean): void => {
  if (typeof document === "undefined" || !document.body) return;
  document.body.classList.toggle("call-active", visible);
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

const isCurrentCall = (
  connection: RTCPeerConnection,
  activeCallId: string,
): boolean => pc === connection && callId === activeCallId;

const teardown = (reason?: string): void => {
  clearDisconnectTimer();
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

  hidePlayPrompt();
  setCallControlsVisible(false);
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
  video.muted = flagState.mute;
};

const showPlayPrompt = (): void => {
  const button = getPlayButton();
  if (!button) return;
  button.classList.add("active");
};

function hidePlayPrompt(): void {
  const button = getPlayButton();
  if (!button) return;
  button.classList.remove("active");
}

const playRemoteVideo = (): void => {
  const video = getRemoteVideo();
  if (!video) return;
  const activeCallId = callId;
  hidePlayPrompt();
  try {
    const result = video.play();
    if (result && typeof result.catch === "function") {
      result.catch((error) => {
        // 通話が終了・置換された後の失敗ではプロンプトを出さない。
        if (!pc || callId !== activeCallId) return;
        console.warn("[webRtcCall] remote video play failed:", error);
        showPlayPrompt();
      });
    }
  } catch (error) {
    if (!pc || callId !== activeCallId) return;
    console.warn("[webRtcCall] remote video play failed:", error);
    showPlayPrompt();
  }
};

const attachRemoteStream = (): void => {
  const video = getRemoteVideo();
  if (!video || !remoteStream) return;
  showOverlay();
  video.srcObject = remoteStream;
  video.muted = flagState.mute;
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
  if (!connection || !activeCallId || data.callId !== activeCallId) return;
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
  if (!connection || !activeCallId || data.callId !== activeCallId) return;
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

  // メディアが届く前でも通話を終了できるよう、シグナリング開始時点で
  // 終了ボタンを表示する。
  setCallControlsVisible(true);
  log(`start as ${assignedRole} (peer: ${activePeerId})`);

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

const onCallEnd = (data: CallEnd): void => {
  if (!data || typeof data.callId !== "string") return;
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

  getEndButton()?.addEventListener("click", (event) => {
    event.stopPropagation();
    hangup("user-hangup");
  });
  getPlayButton()?.addEventListener("click", (event) => {
    event.stopPropagation();
    playRemoteVideo();
  });
  onMuteChange((muted) => {
    const video = getRemoteVideo();
    if (video && video.srcObject) {
      video.muted = muted;
    }
  });
};
