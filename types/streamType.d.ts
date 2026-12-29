import { filterStateType } from "./stateType";

export type buffStateType = {
  source: string;
  audio: ArrayBuffer;
  video: string;
  bufferSize: number;
  duration: number;
  from?: string;
  floating?: boolean;
  filter?: filterStateType;
  timestamp?: number;
  recordIndex?: number;
  // PLAYBACK バッファを録音した端末の client index。
  // `PLAYBACK <client index>` の絞り込みに使う。録音時点の index を保存する。
  recorderIndex?: number;
  id?: string;
};

export type buffArrayType = {
  KICK: {
    audio: Array<ArrayBuffer>;
    video: Array<string>;
    index: number;
  };
  SNARE: {
    audio: Array<ArrayBuffer>;
    video: Array<string>;
    index: number;
  };
  HAT: {
    audio: Array<ArrayBuffer>;
    video: Array<string>;
    index: number;
  };
  SILENCE: {
    audio: Array<ArrayBuffer>;
    video: Array<string>;
    index: number;
  };
  CHAT: {
    audio: Array<ArrayBuffer>;
    video: Array<string>;
    index: number;
  };
  PLAYBACK: {
    audio: Array<ArrayBuffer>;
    video: Array<string>;
    index: number;
  };
  TIMELAPSE: {
    audio: Array<ArrayBuffer>;
    video: Array<string>;
    index: number;
  };
};

export type StreamsType = {
  [key: string]: {
    audio: Array<ArrayBuffer>;
    video: Array<string>;
    index: number;
    bufferSize: number;
  };
};
