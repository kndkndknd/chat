import type { FaceDetectStreamBufferType } from "../../../../../types";

// 受信時は ArrayBuffer、保存後は Float32Array として扱う。
export type FaceDetectStreamBuffer = Omit<
  FaceDetectStreamBufferType,
  "audio"
> & {
  audio: Float32Array;
};

// 顔認識ON時にサーバから届く各ストリームの最新1バッファ。
// この時点では再生せず、表情検知時の再生指示で使う。
export const faceDetectStreamBuffers: {
  [source: string]: FaceDetectStreamBuffer;
} = {};
