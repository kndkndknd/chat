export const MASKED_STREAM_SUFFIX = "_MASKED";

export const toMaskedStreamName = (stream: string): string =>
  `${stream}${MASKED_STREAM_SUFFIX}`;

export const getMaskedBaseStream = (stream: string): string | null => {
  if (!stream.endsWith(MASKED_STREAM_SUFFIX)) return null;
  const base = stream.slice(0, -MASKED_STREAM_SUFFIX.length);
  return base.length > 0 ? base : null;
};

export const isMaskedStreamName = (stream: string): boolean =>
  getMaskedBaseStream(stream) !== null;

// FACEMASK 実行中は対象ストリーム本体と、そのマスク済みストリームの
// 再生をブロックする。
export const isStreamBlockedByFaceMask = (
  source: string,
  runningStream: string | null,
): boolean =>
  runningStream !== null &&
  (source === runningStream || source === toMaskedStreamName(runningStream));
