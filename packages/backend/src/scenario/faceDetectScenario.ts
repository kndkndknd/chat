import { clientState, currentState, streamState } from "../state";
import { execStop } from "../cmd/execStop";
import { recordEmit } from "../stream/recordEmit";
import { chatReqEmit } from "../socket/ioEmit";

const pickClientId = (): string | undefined => {
  const ids = Object.keys(clientState.client);
  if (ids.length === 0) return undefined;
  return ids[Math.floor(Math.random() * ids.length)];
};

// 実行後20秒間は再実行せず、20秒時点で全停止する。
const GUARD_MS = 20 * 1000;

let guardActive = false;

// 顔認識成立時の共通処理のみを行う。
// 1. 全ストリーム停止
// 2. CHAT 開始
// 3. 検出端末への録画リクエスト
// 4. 20秒間の多重実行ガード（20秒後に全停止）
export const faceDetectScenario = async (detectedClientId?: string) => {
  if (guardActive) {
    console.log("[faceDetectScenario] skipped (within 20s guard)");
    return;
  }
  guardActive = true;

  // 顔認識時はまず再生中のストリームをすべて停止する。
  execStop(pickClientId() ?? "all");

  // CHAT を開始する。検出端末があればその端末へ、なければ全体へ要求する。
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

  // 顔認識した端末に10秒間の録画リクエストを送る。
  recordEmit(detectedClientId, false);

  // 20秒後に全停止し、ガードを解除する。
  setTimeout(() => {
    try {
      execStop("all");
    } finally {
      guardActive = false;
      console.log("[faceDetectScenario] guard released (20s)");
    }
  }, GUARD_MS);
};
