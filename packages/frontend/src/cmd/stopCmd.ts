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
import { setFeedbackActive, setChatActive } from "../audioWorklet/noiseCancelWorklet";

export const stopCmd = (fade: number, except?: string) => {
  const currentTime = contextState.audioContext.currentTime;
  // CHAT は STOP 対象。FEEDBACK の except 指定とは独立して解除する。
  setChatActive(false);
  if (except !== "BASS") {
    gainState.bassGain.gain.setValueAtTime(0, 0);
  }
  if (except !== "FEEDBACK") {
    setFeedbackActive(false);
    gainState.feedbackGain.gain.setTargetAtTime(0, currentTime, fade);
  }
  if (except !== "WHITENOISE") {
    gainState.whitenoiseGain.gain.setTargetAtTime(0, currentTime, fade);
  }
  if (except !== "SINEWAVE") {
    gainState.oscGain.gain.setTargetAtTime(0, currentTime, fade);
  }
  if (except !== "SIMULATE") {
    gainState.simulateGain.gain.setTargetAtTime(0, currentTime, fade);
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
  for (const key of Object.keys(streamState.loop)) {
    streamState.loop[key] = [];
  }
  for (const key of Object.keys(loopChunk)) {
    loopChunk[key] = null;
  }
  console.log("stopCmd", streamFlagState);
};
