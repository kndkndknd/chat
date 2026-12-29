export const MIN_VIDEO_CHAT_SAMPLE_RATE = 4000;
export const MAX_VIDEO_CHAT_SAMPLE_RATE = 132300;

// SAMPLERATE コマンド由来の VIDEOCHAT 再生サンプルレートを検証する。
// 範囲外・不正値は undefined に落とし、呼び出し側で既定値 (44100Hz) にフォールバックする。
export const normalizeVideoChatSampleRate = (
  value: unknown,
): number | undefined =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= MIN_VIDEO_CHAT_SAMPLE_RATE &&
  value <= MAX_VIDEO_CHAT_SAMPLE_RATE
    ? value
    : undefined;
