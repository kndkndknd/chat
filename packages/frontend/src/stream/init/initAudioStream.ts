import {
  contextState,
  gainState,
  otherNodeState,
  flagState,
  socketState,
  oscState,
  timelapseState,
} from "../../state";
import { initNoiseCancelNode } from "../../audioWorklet/noiseCancelWorklet";

export const initAudioStream = async (stream) => {
  let mediastreamsource: MediaStreamAudioSourceNode;
  mediastreamsource = contextState.audioContext.createMediaStreamSource(stream);

  // NLMS が使える場合は feedbackGain の手前に入れる。
  // AudioWorklet 非対応（snowleopard 等）や初期化失敗時は従来どおり直結する。
  const noiseCancelNode = await initNoiseCancelNode();
  if (noiseCancelNode) {
    mediastreamsource.connect(noiseCancelNode, 0, 0);
    noiseCancelNode.connect(gainState.feedbackGain);
  } else {
    // mediastreamsource.connect(scriptProcessorState.javascriptnode);
    mediastreamsource.connect(gainState.feedbackGain);
  }
  mediastreamsource.connect(gainState.feedbackReverveGain);
  // feedbackGain -> feedbackMixGain -> masterGain は initAudio で接続済み。
  // scriptProcessorState.javascriptnode.onaudioprocess = onAudioProcess;
  // scriptProcessorState.javascriptnode.connect(gainState.masterGain);
  //rec

  //SIMULATE(old)
  // otherNodeState.analyser = contextState.audioContext.createAnalyser();
  // mediastreamsource.connect(otherNodeState.simFilter);
  // otherNodeState.simFilter.connect(otherNodeState.analyser);
};
