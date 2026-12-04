// WebRTC 通話シグナリング（クライアント → サーバ）の入力検証とルーティング。
// wsServer から分離して、イベント名と検証の組み合わせを単体テストできるようにする。

import {
  endWebRtcCallFromClient,
  relayWebRtcAnswer,
  relayWebRtcIce,
  relayWebRtcOffer,
} from "../webRTC/callSession";
import { WEBRTC_CLIENT_TO_SERVER } from "./webRtcEvents";
import {
  isIceCandidate,
  isRecord,
  isSdpDescription,
  isSignalingId,
} from "./validateMessage";

const WEBRTC_MESSAGE_TYPES = new Set<string>(
  Object.values(WEBRTC_CLIENT_TO_SERVER),
);

// WebRTC のシグナリングイベントなら true を返す。呼び出し側は true のとき
// 通常の switch をスキップする。不正なペイロードも「処理済み」として true を
// 返し、unknown message ログには出さない。
export const handleWebRtcSignalMessage = (
  type: string,
  data: unknown,
  id: string,
): boolean => {
  if (!WEBRTC_MESSAGE_TYPES.has(type)) return false;

  switch (type) {
    case WEBRTC_CLIENT_TO_SERVER.OFFER: {
      if (
        !isRecord(data) ||
        !isSignalingId(data.callId) ||
        !isSignalingId(data.to) ||
        !isSdpDescription(data.offer, "offer")
      ) {
        console.warn("invalid webRtcOfferFromClient data:", id);
        break;
      }
      relayWebRtcOffer(id, data.callId, data.to, data.offer);
      break;
    }

    case WEBRTC_CLIENT_TO_SERVER.ANSWER: {
      if (
        !isRecord(data) ||
        !isSignalingId(data.callId) ||
        !isSignalingId(data.to) ||
        !isSdpDescription(data.answer, "answer")
      ) {
        console.warn("invalid webRtcAnswerFromClient data:", id);
        break;
      }
      relayWebRtcAnswer(id, data.callId, data.to, data.answer);
      break;
    }

    case WEBRTC_CLIENT_TO_SERVER.ICE: {
      if (
        !isRecord(data) ||
        !isSignalingId(data.callId) ||
        !isSignalingId(data.to) ||
        !isIceCandidate(data.candidate)
      ) {
        console.warn("invalid webRtcIceFromClient data:", id);
        break;
      }
      relayWebRtcIce(id, data.callId, data.to, data.candidate);
      break;
    }

    case WEBRTC_CLIENT_TO_SERVER.CALL_END: {
      if (!isRecord(data) || !isSignalingId(data.callId)) {
        console.warn("invalid webRtcCallEndFromClient data:", id);
        break;
      }
      endWebRtcCallFromClient(id, data.callId);
      break;
    }
  }

  return true;
};
