import {
  clientState,
  currentState,
  faceDetectRandomRateState,
  glitchState,
  sampleRateState,
  streamState,
} from "../state";
import { execStop } from "../cmd/execStop";
import { execStreamPreparation } from "../cmd/execStreamPreparation";
import { recordEmit } from "../stream/recordEmit";
import { chatReqEmit } from "../socket/ioEmit";
import { endWebRtcCallIfOrigin, startWebRtcCall } from "../webRTC/callSession";
import type { FaceExpression } from "../faceExpression";

// 実行後20秒間は再実行せず、20秒時点で全停止する。
const GUARD_MS = 20 * 1000;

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

// 顔認識成立時の処理。
// 1. 検出端末への10秒録画リクエスト
// 2. expression の分岐
//    - neutral / sad / angry / fearful / disgusted は CHAT と PLAYBACK を開始
//      （neutral は CHAT の randomrate も20秒間有効化）
//      （負の4表情は GLITCH.CHAT を有効化し、このシナリオが有効化した場合だけ解除）
//    - happy / surprised は WebRTC 通話を開始し、5秒後に CHAT を開始
//      （surprised は CHAT の randomrate も20秒間有効化）
// 3. 20秒間の多重実行ガード（20秒後に全停止・WebRTC 通話終了・GLITCH/randomrate 解除）
export const faceDetectScenario = async (
  expression?: FaceExpression,
  detectedClientId?: string,
) => {
  if (guardActive) {
    console.log("[faceDetectScenario] skipped (within 20s guard)");
    return;
  }
  guardActive = true;
  // このシナリオが GLITCH.CHAT / CHAT randomrate を有効化した場合だけ、
  // ガード終了時に戻す。事前に有効化されていた場合は上書きしない。
  let releaseGlitchChat = false;
  let releaseRandomRate = false;

  // CHAT randomrate は事前に無効な場合だけ有効化し、所有権マーカーを立てる。
  // 既に有効な場合は、このシナリオの終了で解除しない。
  const enableRandomRateForChat = (): void => {
    if (sampleRateState.randomrate.CHAT) return;
    faceDetectRandomRateState.CHAT = true;
    sampleRateState.randomrate.CHAT = true;
    releaseRandomRate = true;
  };

  // ガード解除はセットアップの成否に依存させない。PLAYBACK 準備などの
  // 重い処理より前にタイマーを設置し、実行開始から20秒で必ず解除する。
  setTimeout(() => {
    try {
      execStop("all");
    } finally {
      // 顔認識から開始した通話だけを終了する（WEBRTC コマンド由来は維持）。
      endWebRtcCallIfOrigin("faceDetect", "guard");
      if (releaseGlitchChat) {
        glitchState.glitch.CHAT = false;
      }
      if (releaseRandomRate) {
        sampleRateState.randomrate.CHAT = false;
        faceDetectRandomRateState.CHAT = false;
      }
      guardActive = false;
      console.log("[faceDetectScenario] guard released (20s)");
    }
  }, GUARD_MS);

  // 認識時はストリームを停止しない。停止はガード終了時の execStop("all") で行う。

  // 顔認識した端末に10秒間の録画リクエストを送る。
  recordEmit(detectedClientId, false);

  // 表情ごとに分岐する。
  // neutral と sad / angry / fearful / disgusted は CHAT と PLAYBACK を開始し、
  // 負の4表情では GLITCH.CHAT も有効化する。
  // happy と surprised は WebRTC 通話を開始し、CHAT は5秒後に開始する。
  // （録画とガードは expression によらず実行する）。
  switch (expression) {
    case "neutral":
    case "sad":
    case "angry":
    case "fearful":
    case "disgusted": {
      if (expression === "neutral") {
        enableRandomRateForChat();
      }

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
      if (expression === "surprised") {
        enableRandomRateForChat();
      }

      // 検出端末とランダムなもう1台の間で通話を開始し、5秒後に CHAT も開始する。
      startWebRtcCall(detectedClientId, "faceDetect");
      setTimeout(() => {
        startChat(detectedClientId);
      }, 5000);
      break;
    }
    default:
      break;
  }
};
