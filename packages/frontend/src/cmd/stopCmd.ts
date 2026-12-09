import {
  contextState,
  gainState,
  metronomeState,
  flagState,
  streamFlagState,
  audioWorkletState,
  loopChunk,
  streamState,
} from "../state";
import { clearRecordChunkStates } from "../stream/socketFromServer/recordReqFromServer";

export const stopCmd = (fade: number, except?: string) => {
  // /nosound の制御端末など、Web Audio 初期化前でも STOP は届く。
  // 音声ノードが無い場合は音声だけをスキップし、状態のリセットは行う。
  const audioContext = contextState.audioContext;
  if (audioContext) {
    const currentTime = audioContext.currentTime;
    if (except !== "BASS") {
      gainState.bassGain?.gain.setValueAtTime(0, 0);
    }
    if (except !== "FEEDBACK") {
      gainState.feedbackGain?.gain.setTargetAtTime(0, currentTime, fade);
    }
    if (except !== "WHITENOISE") {
      gainState.whitenoiseGain?.gain.setTargetAtTime(0, currentTime, fade);
    }
    if (except !== "SINEWAVE") {
      gainState.oscGain?.gain.setTargetAtTime(0, currentTime, fade);
    }
    if (except !== "SIMULATE") {
      gainState.simulateGain?.gain.setTargetAtTime(0, currentTime, fade);
    }
  }
  if (metronomeState.intervalId && except !== "METRONOME") {
    clearInterval(metronomeState.intervalId);
  }
  flagState.simulate = false;
  for (let key in streamFlagState) {
    streamFlagState[key] = false;
  }

  for (const key in audioWorkletState.chat.flag) {
    audioWorkletState.chat.flag[key] = false;
  }
  clearRecordChunkStates();
  for (const key of Object.keys(streamState.loop)) {
    streamState.loop[key] = [];
  }
  for (const key of Object.keys(loopChunk)) {
    loopChunk[key] = null;
  }
  console.log("stopCmd", streamFlagState);
};
