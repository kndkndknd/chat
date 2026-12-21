import { filterStateType } from "../../../../../types";

export type FaceDetectStreamBuffer = {
  source: string;
  audio: Float32Array;
  video?: string;
  sampleRate: number;
  glitch: boolean;
  bufferSize: number;
  duration?: number;
  filter?: filterStateType;
};

// 顔認識ON時にサーバから届く各ストリームの最新1バッファ。
// この時点では再生せず、表情検知時の再生指示で使う。
export const faceDetectStreamBuffers: {
  [source: string]: FaceDetectStreamBuffer;
} = {};
