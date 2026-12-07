// ナイトモード用の消音制御。
// masterPanner と muteGain の間に専用の nightModeGain を置き、ナイトモード中だけ
// 最終出力を 0 にする。通常の MUTE や MASTER 音量設定とは独立しているため、
// ナイトモード解除時に元の音量へ戻す処理は不要。
import { contextState, flagState, gainState } from "./state";

type NightModeListener = (active: boolean) => void;

const listeners = new Set<NightModeListener>();

// ナイトモードの ON/OFF を、Web Audio 以外の音声出力（読み上げ・WebRTC）へ伝える。
export const onNightModeChange = (
  listener: NightModeListener,
): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const setNightModeAudio = (active: boolean): void => {
  flagState.nightMode = active;
  listeners.forEach((listener) => listener(active));

  const ctx = contextState.audioContext;
  const node = gainState.nightModeGain;
  if (!ctx || !node) return;
  node.gain.setTargetAtTime(active ? 0 : 1, ctx.currentTime, 0);
};
