// WebRTC 通話シグナリングの共有型。
// バックエンドの callSession / wsServer とフロントエンドの callClient の間で
// イベント名とペイロードの形を揃えるために使用する。

export type webRtcCallOriginType = "faceDetect" | "command";

export type webRtcRoleType = "offerer" | "answerer";

export type webRtcSdpType = {
  // RTCSdpType と同じ集合。サーバの入力検証では offer / answer だけを許可する。
  type: "offer" | "answer" | "pranswer" | "rollback";
  sdp?: string;
};

export type webRtcIceCandidateType = {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
};

export type webRtcCallType = {
  callId: string;
  offererId: string;
  answererId: string;
  origin: webRtcCallOriginType;
};

export type webRtcCallStartType = {
  callId: string;
  peerId: string;
  role: webRtcRoleType;
  // "command" は answerer の承諾が必要。"faceDetect" は自動応答。
  origin: webRtcCallOriginType;
};

export type webRtcOfferSignalType = {
  callId: string;
  from: string;
  offer: webRtcSdpType;
};

export type webRtcAnswerSignalType = {
  callId: string;
  from: string;
  answer: webRtcSdpType;
};

export type webRtcIceSignalType = {
  callId: string;
  from: string;
  candidate: webRtcIceCandidateType;
};

export type webRtcCallEndType = {
  callId: string;
  reason: string;
};

export type webRtcServerToClientEventMapType = {
  CALL_START: "webRtcCallStartFromServer";
  OFFER: "webRtcOfferFromServer";
  ANSWER: "webRtcAnswerFromServer";
  ICE: "webRtcIceFromServer";
  CALL_END: "webRtcCallEndFromServer";
};

export type webRtcClientToServerEventMapType = {
  OFFER: "webRtcOfferFromClient";
  ANSWER: "webRtcAnswerFromClient";
  ICE: "webRtcIceFromClient";
  CALL_END: "webRtcCallEndFromClient";
};

export type webRtcServerToClientEventType =
  webRtcServerToClientEventMapType[keyof webRtcServerToClientEventMapType];

export type webRtcClientToServerEventType =
  webRtcClientToServerEventMapType[keyof webRtcClientToServerEventMapType];
