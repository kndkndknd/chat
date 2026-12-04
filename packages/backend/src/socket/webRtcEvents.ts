import type {
  webRtcClientToServerEventMapType,
  webRtcServerToClientEventMapType,
} from "../../../../types";

// イベント名は両端末で共有する型（webRtc*EventMapType）で検証する。
// 実行時の文字列を共有パッケージに置けないため、送受信の定数は
// バックエンド / フロントエンドに同じキーで定義し、型で一致を保証する。
export const WEBRTC_SERVER_TO_CLIENT = {
  CALL_START: "webRtcCallStartFromServer",
  OFFER: "webRtcOfferFromServer",
  ANSWER: "webRtcAnswerFromServer",
  ICE: "webRtcIceFromServer",
  CALL_END: "webRtcCallEndFromServer",
} as const satisfies webRtcServerToClientEventMapType;

export const WEBRTC_CLIENT_TO_SERVER = {
  OFFER: "webRtcOfferFromClient",
  ANSWER: "webRtcAnswerFromClient",
  ICE: "webRtcIceFromClient",
  CALL_END: "webRtcCallEndFromClient",
} as const satisfies webRtcClientToServerEventMapType;
