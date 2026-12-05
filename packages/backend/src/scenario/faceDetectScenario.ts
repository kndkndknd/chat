import { clientState, currentState, glitchState, streamState } from "../state";
import { execStop } from "../cmd/execStop";
import { execStreamPreparation } from "../cmd/execStreamPreparation";
import { recordEmit } from "../stream/recordEmit";
import { chatReqEmit } from "../socket/ioEmit";
import { endWebRtcCallIfOrigin, startWebRtcCall } from "../webRTC/callSession";
import type { FaceExpression } from "../faceExpression";

// 実行後60秒間は再実行せず、60秒時点で全停止する。
const GUARD_MS = 60 * 1000;

let guardActive = false;

// CHAT を開始する。検出端末があればその端末へ、なければ全体へ要求する。
const startChat = (detectedClientId?: string): void => {
  streamState.target.CHAT = detectedClientId
    ? [detectedClientId]
    : streamState.target.CHAT;
  currentState.stream.CHAT = true;
  if (detectedClientId !== undefined && detectedClientId !== null) {
    chatReqEmit(detectedClientId);
  } else {
    chatReqEmit();
  }
  setTimeout(() => {
    streamState.target.CHAT = Object.keys(clientState.client);
  }, 5000);
};

// 顔認識成立時の共通処理のみを行う。
// 1. 全ストリーム停止
// 2. 検出端末への録画リクエスト
// 3. expression の分岐
//    - neutral / sad / angry / fearful / disgusted は CHAT と PLAYBACK を開始
//      （負の4表情は GLITCH.CHAT を有効化し、このシナリオが有効化した場合だけ解除）
//    - happy / surprised は CHAT と WebRTC 通話を開始
// 4. 60秒間の多重実行ガード（60秒後に全停止・WebRTC 通話終了・GLITCH.CHAT 解除）
export const faceDetectScenario = async (
  expression?: FaceExpression,
  detectedClientId?: string,
) => {
  if (guardActive) {
    console.log("[faceDetectScenario] skipped (within 60s guard)");
    return;
  }
  guardActive = true;
  // このシナリオが GLITCH.CHAT を true にした場合だけ、ガード終了時に戻す。
  // 事前に有効化されていた場合や、ガード中に操作された状態を上書きしない。
  let releaseGlitchChat = false;

  // ガード解除はセットアップの成否に依存させない。PLAYBACK 準備などの
  // 重い処理より前にタイマーを設置し、実行開始から60秒で必ず解除する。
  setTimeout(() => {
    try {
      execStop("all");
    } finally {
      // 顔認識から開始した通話だけを終了する（WEBRTC コマンド由来は維持）。
      endWebRtcCallIfOrigin("faceDetect", "guard");
      if (releaseGlitchChat) {
        glitchState.glitch.CHAT = false;
      }
      guardActive = false;
      console.log("[faceDetectScenario] guard released (60s)");
    }
  }, GUARD_MS);

  // 顔認識時はまず再生中のストリームをすべて停止する。
  execStop("all");
  // 顔認識した端末に10秒間の録画リクエストを送る。
  recordEmit(detectedClientId, false);

  // 表情ごとに分岐する。
  // neutral と sad / angry / fearful / disgusted は CHAT と PLAYBACK を開始し、
  // 負の4表情では GLITCH.CHAT も有効化する。
  // happy と surprised は CHAT と WebRTC 通話を開始する。
  // （停止・録画・ガードは expression によらず実行する）。
  switch (expression) {
    case "neutral":
    case "sad":
    case "angry":
    case "fearful":
    case "disgusted": {
      // 負の感情では CHAT のグリッチ効果を有効化する。
      // 既に有効な場合は、このシナリオの終了で解除しない。
      if (expression !== "neutral" && !glitchState.glitch.CHAT) {
        glitchState.glitch.CHAT = true;
        releaseGlitchChat = true;
      }
      startChat(detectedClientId);
      try {
        await execStreamPreparation("PLAYBACK", detectedClientId ?? "all");
      } catch (error) {
        console.error("[faceDetectScenario] failed to start PLAYBACK:", error);
      }
      break;
    }
    case "happy":
    case "surprised": {
      // 検出端末とランダムなもう1台の間で通話を開始し、CHAT も開始する。
      startWebRtcCall(detectedClientId, "faceDetect");
      startChat(detectedClientId);
      break;
    }
    default:
      break;
  }
};
