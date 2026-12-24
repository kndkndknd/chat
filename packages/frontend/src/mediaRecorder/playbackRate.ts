export const VIDEO_CHAT_REFERENCE_SAMPLE_RATE = 44100;
export const VIDEO_CHAT_MIN_PLAYBACK_RATE = 0.25;
export const VIDEO_CHAT_MAX_PLAYBACK_RATE = 4.0;

/**
 * 録音元音声トラックのサンプルレートから VIDEOCHAT の再生速度を求める。
 * 44100Hz を 1 倍速の基準とし、0.25〜4.0 倍にクランプする。
 * 未指定・不正値は 1 倍速にする。
 */
export const resolveVideoChatPlaybackRate = (sampleRate?: number): number => {
  if (
    sampleRate === undefined ||
    !Number.isFinite(sampleRate) ||
    sampleRate <= 0
  ) {
    return 1;
  }
  const rate = sampleRate / VIDEO_CHAT_REFERENCE_SAMPLE_RATE;
  return Math.min(
    VIDEO_CHAT_MAX_PLAYBACK_RATE,
    Math.max(VIDEO_CHAT_MIN_PLAYBACK_RATE, rate),
  );
};
