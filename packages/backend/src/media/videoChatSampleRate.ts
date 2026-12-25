export const MAX_VIDEO_CHAT_SAMPLE_RATE = 192000;

// SAMPLERATE コマンド由来の VIDEOCHAT 再生サンプルレートを検証する。
// 未指定・不正値は undefined に落とし、呼び出し側で既定値 (44100Hz) にフォールバックする。
export const normalizeVideoChatSampleRate = (
  value: unknown,
): number | undefined =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value > 0 &&
  value <= MAX_VIDEO_CHAT_SAMPLE_RATE
    ? value
    : undefined;
