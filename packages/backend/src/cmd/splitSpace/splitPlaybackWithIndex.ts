import { execStreamPreparation } from "../execStreamPreparation";
import { clientState } from "../../state";
import { streamsRedis } from "../../data";
import { stringEmit } from "../../socket/ioEmit";
import { getFaceMaskRunningStream } from "../../faceMask/state";
import { isStreamBlockedByFaceMask } from "../../faceMask/streamName";

/**
 * `PLAYBACK <client index>`:
 * 指定した端末 index で録音されたバッファだけを再生する。
 *
 * 番号は `<index> <cmd>` と同じ client index（録音した端末）。
 * 再生先は従来どおりランダムな stream client。
 */
export const splitPlaybackWithIndex = async (recorderIndex: number) => {
  if (isStreamBlockedByFaceMask("PLAYBACK", getFaceMaskRunningStream())) {
    console.log("[faceMask] PLAYBACK blocked");
    return;
  }

  if (!Number.isInteger(recorderIndex) || recorderIndex < 0) {
    stringEmit(`PLAYBACK: invalid client index ${recorderIndex}`, true);
    return;
  }

  // 該当バッファが無い場合は、再生先を変更せずにメッセージだけ出す。
  // execStream 側でも同じ検証をするが、ここで先に確認することで
  // 再生中のセッションを意図せず止めない。
  const positions = await streamsRedis.getPositionsByRecorderIndex(
    "PLAYBACK",
    recorderIndex,
  );
  if (positions.length === 0) {
    stringEmit(`NO BUFFER: PLAYBACK ${recorderIndex}`, true);
    return;
  }

  const candidates = Object.keys(clientState.client).filter(
    (id) => clientState.client[id].stream === true,
  );
  if (candidates.length === 0) {
    stringEmit("PLAYBACK: no stream client", true);
    return;
  }
  const randomClientId =
    candidates[Math.floor(Math.random() * candidates.length)];
  await execStreamPreparation(
    "PLAYBACK",
    randomClientId,
    undefined,
    undefined,
    undefined,
    randomClientId,
    recorderIndex,
  );
  stringEmit(
    `PLAYBACK ${recorderIndex}: ${positions.length} buffers`,
    true,
  );
};
