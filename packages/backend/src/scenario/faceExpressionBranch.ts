import { execCmd } from "../cmd/execCmd";
import { execSinewave } from "../cmd/execSinewave";
import { receiveEnter } from "../cmd/receiveEnter";
import {
  playFaceDetectChatEmit,
  playFaceDetectStreamEmit,
} from "../socket/ioEmit";
import { clientState, currentState } from "../state";
import { getFaceDetectStreamSources } from "../stream/faceDetectStreams";
import {
  isFaceDetectOwnedStream,
  ownFaceDetectCommand,
  ownFaceDetectSinewave,
  ownFaceDetectStream,
} from "./faceDetectOwnership";

const RANDOM_FREQUENCY_MIN_HZ = 200;
const RANDOM_FREQUENCY_MAX_HZ = 20000;

// フロントから送信された表情名で分岐し、顔認識した端末へコマンドを実行する。
// ストリーム開始は receiveEnter の完了を待ってから所有登録する
// （execStreamPreparation 内の解放処理より後に所有権を付けるため）。
export const branchFaceExpression = async (
  expression: string | undefined,
  targetId: string
): Promise<void> => {
  // 未登録IDでは pickupCmdTarget が別端末へフォールバックするため、
  // 対象端末が登録されている場合だけ実行する。
  if (!targetId || clientState.client[targetId] === undefined) return;

  switch (expression) {
    case "neutral": {
      // 既に鳴っている場合はユーザー操作を尊重して上書き・所有しない。
      if (currentState.sinewave[targetId] !== undefined) break;
      const frequency =
        RANDOM_FREQUENCY_MIN_HZ +
        Math.random() * (RANDOM_FREQUENCY_MAX_HZ - RANDOM_FREQUENCY_MIN_HZ);
      execSinewave(frequency, targetId);
      ownFaceDetectSinewave(targetId, targetId, frequency);
      break;
    }
    case "disgusted":
      if (currentState.cmd.WHITENOISE.includes(targetId)) break;
      execCmd("WHITENOISE", targetId);
      ownFaceDetectCommand(targetId, "WHITENOISE", targetId);
      break;
    case "sad":
      if (currentState.cmd.FEEDBACK.includes(targetId)) break;
      execCmd("FEEDBACK", targetId);
      ownFaceDetectCommand(targetId, "FEEDBACK", targetId);
      break;
    case "angry":
      execCmd("CLICK", targetId);
      break;
    case "happy":
      // 検出端末のフロントエンドが保持している最新の chat 用1チャンクを再生させる。
      playFaceDetectChatEmit(targetId);
      // 通常の CHAT コマンドも同時に実行する。宛先は検出端末だけに限定する。
      // 既に CHAT が動作中なら触らない。
      if (!currentState.stream.CHAT) {
        await receiveEnter("CHAT", targetId, [targetId]);
        ownFaceDetectStream(targetId, "CHAT");
      } else if (isFaceDetectOwnedStream("CHAT")) {
        // 別の顔認識が開始済みの CHAT には、この端末も所有者として加わる。
        ownFaceDetectStream(targetId, "CHAT");
      }
      break;
    case "fearful":
    case "surprised": {
      // 顔認識ON時に保存したストリームから1件をランダムに選び、
      // 検出端末でその保存バッファを再生しつつ、通常のストリームコマンドも開始する。
      const sources = getFaceDetectStreamSources();
      if (sources.length === 0) break;
      const source = sources[Math.floor(Math.random() * sources.length)];
      playFaceDetectStreamEmit(source, targetId);
      if (!currentState.stream[source]) {
        await receiveEnter(source, targetId);
        ownFaceDetectStream(targetId, source);
      } else if (isFaceDetectOwnedStream(source)) {
        // 別の顔認識が開始済みのストリームには、この端末も所有者として加わる。
        ownFaceDetectStream(targetId, source);
      }
      break;
    }
    default:
      break;
  }
};
