export const VIDEO_CHAT_REFERENCE_SAMPLE_RATE = 44100;
export const VIDEO_CHAT_MIN_SAMPLE_RATE = 4000;
export const VIDEO_CHAT_MAX_SAMPLE_RATE = 132300;
export const VIDEO_CHAT_MIN_PLAYBACK_RATE =
  VIDEO_CHAT_MIN_SAMPLE_RATE / VIDEO_CHAT_REFERENCE_SAMPLE_RATE;
export const VIDEO_CHAT_MAX_PLAYBACK_RATE =
  VIDEO_CHAT_MAX_SAMPLE_RATE / VIDEO_CHAT_REFERENCE_SAMPLE_RATE;

/**
 * 再生サンプルレートから VIDEOCHAT の再生速度を求める。
 * 44100Hz を 1 倍速の基準とし、4000Hz〜132300Hz 相当（約0.0907〜3.0倍）にクランプする。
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
