export const audioWorkletState = {
  chat: {
    audioWorklet: null as AudioWorkletNode | ScriptProcessorNode | null,
    // chat-processor へ渡す入力。raw は生マイク、clean は NLMS 後マイク。
    rawInput: null as AudioNode | null,
    cleanInput: null as AudioNode | null,
    length: 8192,
    flag: {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
    } as {
      [key: string]: boolean;
    },
    recordIndex: {
      PLAYBACK: 0,
    } as {
      [key: string]: number;
    },
  },
  whitenoise: {
    audioWorklet: null as AudioWorkletNode | ScriptProcessorNode | null,
  },
};
