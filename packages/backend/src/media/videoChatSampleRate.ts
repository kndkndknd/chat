export const MAX_VIDEO_CHAT_SAMPLE_RATE = 192000;

// 未指定・不正値は undefined に落とし、再生側で 1 倍速フォールバックさせる。
export const normalizeVideoChatSampleRate = (
  value: unknown,
): number | undefined =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value > 0 &&
  value <= MAX_VIDEO_CHAT_SAMPLE_RATE
    ? value
    : undefined;
