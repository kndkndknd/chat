import type {
  webRtcClientToServerEventMapType,
  webRtcServerToClientEventMapType,
} from "../../../../types";

// バックエンドの packages/backend/src/socket/webRtcEvents.ts と同じ値。
// 共有型の map でキーと値を型チェックするため、変更時の不一致はビルドで検出できる。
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
