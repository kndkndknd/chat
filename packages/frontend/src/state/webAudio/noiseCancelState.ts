export const noiseCancelState = {
  // NOISECANCEL コマンドで切り替えるモード。
  modeEnabled: false,
  // FEEDBACK コマンドで実際に feedbackGain を開けている間だけ true。
  feedbackActive: false,
  // CHAT セッション中だけ true。PLAYBACK/TIMELAPSE では true にしない。
  chatActive: false,
  // 初期化済みの AudioWorkletNode。未対応環境では null のまま。
  node: null as AudioWorkletNode | null,
  // 参照信号用の循環グラフ用 DelayNode。
  referenceDelay: null as DelayNode | null,
  ready: false,
};
