import { streamsRedis } from "../data";
import { ensureStreamState } from "../stream/restoreStreamState";
import { toMaskedStreamName } from "./streamName";

// FACEMASK 実行時に <stream>_MASKED を通常の再生ストリームとして登録する。
// buff は元ストリームと共有するため、streams:keys と state だけを初期化する。
export const registerMaskedStream = async (stream: string): Promise<void> => {
  const maskedStream = toMaskedStreamName(stream);
  await streamsRedis.initKey(maskedStream);
  ensureStreamState(maskedStream);
};
