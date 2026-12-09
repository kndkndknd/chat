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

// 顔認識が途切れたと判定してから停止するまでの猶予。
const STOP_DELAY_MS = 5 * 1000;
// 検出結果の連続失敗がこの回数に達したら「顔認識が途切れた」と判定する。
// 1回の取りこぼしでは停止せず、2回に1回成功していれば継続とみなす。
const CONSECUTIVE_MISS_LIMIT = 2;
// 検出結果の通知自体が途絶えた場合（切断・顔検出OFFなど）の保険。
// 通常は失敗通知が届くため、このタイマーより先に停止判定される。
const SILENCE_TIMEOUT_MS = 10 * 1000;

const START_CHAT_DELAY_MS = 3000;

// 顔認識シナリオが randomrate を操作するストリーム。
const RANDOM_RATE_STREAMS = ["CHAT", "PLAYBACK"] as const;

export type FaceDetectResult = {
  detected: boolean;
  expression?: FaceExpression;
  detectedClientId?: string;
};

export type FaceDetectScenarioStatus = "started" | "continued" | "ignored";

let scenarioActive = false;
// 停止判定後、5秒後の停止を待っている状態。この間の再検出では停止を
// キャンセルしない（停止動作は必ず実行する）。
let stopPending = false;
let stopTimer: ReturnType<typeof setTimeout> | null = null;
let silenceTimer: ReturnType<typeof setTimeout> | null = null;
let consecutiveMisses = 0;
// このシナリオが GLITCH.CHAT / randomrate を有効化した場合だけ、
// 停止時に戻す。事前に有効化されていた場合は上書きしない。
let releaseGlitchChat = false;
const releaseRandomRate = {
  CHAT: false,
  PLAYBACK: false,
};
// 遅延実行する startChat などが、停止後の新しいシナリオへ影響しないための世代番号。
let scenarioGeneration = 0;
// 現在のシナリオ中に一度でも顔を検出した端末。未検出端末の失敗通知は無視する。
const participatingClients = new Set<string>();

const clearTimer = (timer: ReturnType<typeof setTimeout> | null): null => {
  if (timer !== null) clearTimeout(timer);
  return null;
};

// CHAT を開始する。検出端末があればその端末へ、なければ全体へ要求する。
const startChat = (
  detectedClientId: string | undefined,
  generation: number,
): void => {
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
    // 停止済み、停止待ち、または次のシナリオが始まっていたら何もしない。
    if (generation !== scenarioGeneration || stopPending) return;
    streamState.target.CHAT = Object.keys(clientState.client);
  }, START_CHAT_DELAY_MS);
};

const stopScenario = (): void => {
  if (!scenarioActive) return;
  // 停止後の遅延コールバックを無効にする。
  scenarioGeneration++;
  try {
    execStop("all");
  } finally {
    // 顔認識から開始した通話だけを終了する（WEBRTC コマンド由来は維持）。
    endWebRtcCallIfOrigin("faceDetect", "guard");
    if (releaseGlitchChat) {
      glitchState.glitch.CHAT = false;
    }
    for (const stream of RANDOM_RATE_STREAMS) {
      if (!releaseRandomRate[stream]) continue;
      sampleRateState.randomrate[stream] = false;
      faceDetectRandomRateState[stream] = false;
    }
    scenarioActive = false;
    stopPending = false;
    consecutiveMisses = 0;
    participatingClients.clear();
    releaseGlitchChat = false;
    for (const stream of RANDOM_RATE_STREAMS) {
      releaseRandomRate[stream] = false;
    }
    silenceTimer = clearTimer(silenceTimer);
    stopTimer = clearTimer(stopTimer);
    console.log(
      `[faceDetectScenario] stopped (${STOP_DELAY_MS}ms after detection lost)`,
    );
  }
};

const beginStopCountdown = (reason: string): void => {
  if (!scenarioActive || stopPending) return;
  stopPending = true;
  silenceTimer = clearTimer(silenceTimer);
  stopTimer = setTimeout(stopScenario, STOP_DELAY_MS);
  console.log(
    `[faceDetectScenario] detection lost (${reason}); stop in ${STOP_DELAY_MS}ms`,
  );
};

// 成功通知が来なくなった場合の保険。通常は失敗通知の連続で判定する。
const armSilenceTimer = (): void => {
  silenceTimer = clearTimer(silenceTimer);
  silenceTimer = setTimeout(() => {
    silenceTimer = null;
    beginStopCountdown("no detection reports");
  }, SILENCE_TIMEOUT_MS);
};

const handleMiss = (clientId: string | undefined): void => {
  if (!scenarioActive || stopPending) return;
  // このシナリオで一度も顔を検出していない端末の失敗は無視する。
  if (clientId !== undefined && !participatingClients.has(clientId)) return;
  consecutiveMisses++;
  if (consecutiveMisses >= CONSECUTIVE_MISS_LIMIT) {
    beginStopCountdown(`${CONSECUTIVE_MISS_LIMIT} consecutive misses`);
  }
};

// 顔認識成立時の処理。
// 1. 検出端末への30チャンク録画リクエスト
// 2. expression の分岐
//    - neutral / surprised は CHAT と PLAYBACK を開始
//      （surprised は CHAT / PLAYBACK の randomrate も有効化）
//    - sad / angry / fearful / disgusted は GLITCH.CHAT を有効化して
//      neutral と同じ CHAT + PLAYBACK を開始
//      （GLITCH.CHAT はこのシナリオが有効化した場合だけ解除）
//    - happy は WebRTC 通話と CHAT を同時に開始
//    - neutral / surprised / happy は既存の GLITCH.CHAT を解除
// 3. 以降は検出結果を受け取り、2回連続で失敗した時点から5秒後に
//    全停止・WebRTC 通話終了・GLITCH/randomrate 解除を行う。
const startScenario = async (
  expression?: FaceExpression,
  detectedClientId?: string,
): Promise<void> => {
  scenarioActive = true;
  stopPending = false;
  consecutiveMisses = 0;
  releaseGlitchChat = false;
  for (const stream of RANDOM_RATE_STREAMS) {
    releaseRandomRate[stream] = false;
  }
  participatingClients.clear();
  if (detectedClientId !== undefined && detectedClientId !== null) {
    participatingClients.add(detectedClientId);
  }
  const generation = ++scenarioGeneration;

  // 通知が途絶えた場合に備え、セットアップの成否に依存させずタイマーを設置する。
  armSilenceTimer();

  // CHAT / PLAYBACK の randomrate は事前に無効な場合だけ有効化し、
  // ストリームごとに所有権マーカーを立てる。既に有効な場合は解除しない。
  const enableRandomRate = (): void => {
    for (const stream of RANDOM_RATE_STREAMS) {
      if (sampleRateState.randomrate[stream]) continue;
      faceDetectRandomRateState[stream] = true;
      sampleRateState.randomrate[stream] = true;
      releaseRandomRate[stream] = true;
    }
  };

  // 認識時はストリームを停止しない。停止は検出が途切れた後の停止動作で行う。

  // 顔認識した端末に30チャンク分の録画リクエストを送る。
  recordEmit(detectedClientId, false);

  // 表情ごとに分岐する。
  // neutral / surprised と sad / angry / fearful / disgusted は CHAT と PLAYBACK を開始する。
  // surprised は CHAT / PLAYBACK の randomrate も有効化し、
  // 負の4表情は GLITCH.CHAT も有効化する。
  // happy は WebRTC 通話と CHAT を同時に開始する。
  // neutral / surprised / happy は既存の GLITCH.CHAT を解除する。
  // （録画と停止判定は expression によらず実行する）。
  switch (expression) {
    case "neutral":
    case "surprised": {
      if (expression === "surprised") {
        enableRandomRate();
      }
      // neutral / surprised は既存の GLITCH.CHAT を解除する。
      if (glitchState.glitch.CHAT) {
        glitchState.glitch.CHAT = false;
      }

      startChat(detectedClientId, generation);
      try {
        await execStreamPreparation("PLAYBACK", detectedClientId ?? "all");
      } catch (error) {
        console.error("[faceDetectScenario] failed to start PLAYBACK:", error);
      }
      break;
    }
    case "sad":
    case "angry":
    case "fearful":
    case "disgusted": {
      // 負の感情では CHAT のグリッチ効果を有効化する。
      // 既に有効な場合は、このシナリオの終了で解除しない。
      if (!glitchState.glitch.CHAT) {
        glitchState.glitch.CHAT = true;
        releaseGlitchChat = true;
      }
      startChat(detectedClientId, generation);
      try {
        await execStreamPreparation("PLAYBACK", detectedClientId ?? "all");
      } catch (error) {
        console.error("[faceDetectScenario] failed to start PLAYBACK:", error);
      }
      break;
    }
    case "happy": {
      // happy は既存の GLITCH.CHAT を解除する。
      if (glitchState.glitch.CHAT) {
        glitchState.glitch.CHAT = false;
      }

      // 検出端末とランダムなもう1台の間で通話を開始し、同時に CHAT も開始する。
      startWebRtcCall(detectedClientId, "faceDetect");
      if (generation !== scenarioGeneration || stopPending) return;
      startChat(detectedClientId, generation);
      break;
    }
    default:
      break;
  }
};

// 検出結果（成功・失敗の両方）を受け取るエントリポイント。
// 成功:
//   - シナリオが無ければ開始する。
//   - 実行中なら連続失敗回数をリセットする（セットアップは再実行しない）。
// 失敗:
//   - 実行中のみ連続失敗回数を加算し、2回連続で停止判定に入る。
export const receiveFaceDetectResult = async (
  result: FaceDetectResult,
): Promise<FaceDetectScenarioStatus> => {
  if (!result.detected) {
    handleMiss(result.detectedClientId);
    return "ignored";
  }

  // 停止待ちに入った後は、再検出があっても停止をキャンセルしない。
  if (stopPending) {
    return "ignored";
  }

  if (scenarioActive) {
    consecutiveMisses = 0;
    if (
      result.detectedClientId !== undefined &&
      result.detectedClientId !== null
    ) {
      participatingClients.add(result.detectedClientId);
    }
    armSilenceTimer();
    return "continued";
  }

  await startScenario(result.expression, result.detectedClientId);
  return "started";
};
