// stream.client = {flag, bpm, beat}

export type gainStateType = {
  MASTER: number;
  SINEWAVE: number;
  FEEDBACK: number;
  WHITENOISE: number;
  CLICK: number;
  BASS: number;
  CHAT: number;
  GLITCH: number;
  SIMULATE: number;
  METRONOME: number;
};

export type cmdStateType = {
  GAIN: gainStateType;
  FADE: {
    IN: number;
    OUT: number;
  };
  SINEWAVE: {
    [key: string]: number;
  };
  PORTAMENT: number;
  VOICE: Array<string>;
  voiceLang: string;
  voiceGender: voiceGenderType;
  METRONOME: {
    [key: string]: number;
  };
  CLICKFREQ: number;
};

export type streamStateType = {
  basisBufferSize: number;
  random: {
    [key: string]: boolean;
  };
  grid: {
    [key: string]: boolean;
  };
  target: {
    [key: string]: Array<string>;
  };
  filter: {
    [key: string]: filterStateType;
  };
  timelapse: boolean;
  floating: boolean;
  tile: boolean;
  pa: {
    [key: string]: boolean;
  };
  loop: {
    [key: string]: Array<string>;
  };
  // CHAT の入力/出力端末を端末 index で制限する。空配列 = デフォルト全端末。
  chatIn: number[];
  chatOut: number[];
};

export type filterStateType = {
  flag: boolean;
  type:
    | "lowpass"
    | "highpass"
    | "bandpass"
    | "lowshelf"
    | "highshelf"
    | "peaking"
    | "notch"
    | "allpass";
  frequency: number;
  Q: number;
  gain: number;
};

export type glitchStateType = {
  glitch: {
    [key: string]: boolean;
  };
  glitchSampleRate: number;
};

export type sampleRateStateType = {
  sampleRate: {
    [key: string]: number;
  };
  randomrate: {
    [key: string]: boolean;
  };
  randomraterange: {
    [key: string]: {
      min: number;
      max: number;
    };
  };
  randomratemode: "diatonic" | "serial" | "random" | "uniform" | "randomrange";
  randomratekey: string;
  randomratenote: {
    [key: string]: boolean;
  };
};

export type videoChatStateType = {
  lengthRange: {
    minMs: number;
    maxMs: number;
  };
  // VIDEOCHAT の入力/出力端末を端末 index で制限する。空配列 = デフォルト全端末。
  inIndices: number[];
  outIndices: number[];
};

export type clientStateType = {
  client: {
    [key: string]: {
      ipAddress: string;
      urlPathName: string;
      projection: boolean;
      stream: boolean;
      // VIDEOCHAT の中継対象にするか。接続時は stream と同じ値で初期化する。
      videoChatTarget: boolean;
      // Tab5 クライアントか。true のとき VIDEOCHAT を MJPEG + PCM でやり取りする。
      tab5?: boolean;
      mobile: boolean;
      position: {
        top: number;
        left: number;
        width: number;
        height: number;
      };
      self: boolean;
      snowLeopard: boolean;
      index: number;
      facedetection: boolean;
      hanged: boolean;
      noiseCancel: boolean;
      torchSupported: boolean;
    };
  };
  arduinoClient?: {
    [key: string]: boolean;
  }
  cmdClient: string[];
  streamClient: string[];
  sinewaveClient: string[];
  paCmdClient: string[];
  paStreamClient: string[];
};

export type currentStateType = {
  cmd: {
    FEEDBACK: Array<string>; // 発音しているIDの配列にする
    WHITENOISE: Array<string>;
    CLICK: Array<string>; // 管理する意味なさそう…
    BASS: Array<string>;
    METRONOME: Array<string>;
  };
  sinewave: {
    [key: string]: number;
  };
  stream: {
    [key: string]: boolean;
  };
  RECORD: boolean;
  WHOLE: boolean;
};

export type previousStateType = {
  text: string;
  cmd: {
    FEEDBACK: Array<string>; // 発音しているIDの配列にする
    WHITENOISE: Array<string>;
    CLICK: Array<string>; // 管理する意味なさそう…
    BASS: Array<string>;
    METRONOME: Array<string>;
  };
  sinewave: {
    [key: string]: number;
  };
  stream: {
    [key: string]: boolean;
  };
  RECORD: boolean;
};


export type webStateType = {
  flag: boolean;
  type: string;
  url: string;
};

export type bpmStateType = {
  client: { [key: string]: number };
  stream: { [key: string]: number };
  METRONOME: number;
  MODULATION: number;
};

export type voskModelType = "fr" | "en" | "ja";
export type voiceGenderType = "default" | "male" | "female";

export type flagStateType = {
  clockMode: boolean;
  emoji: boolean;
  timer: boolean;
  vosk: boolean;
  voskModel: voskModelType;
  voskTimbre: boolean;
  scenario: boolean;
  mute: boolean;
};

export type arduinoStateType = {
  host: string;
  port: number;
  connected: boolean;
  relay: "on" | "off";
};

export type m5StateType = {
  rotation: arduinoStateType;
  vibration: arduinoStateType;
};
