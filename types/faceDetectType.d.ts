import { filterStateType } from "./stateType";

// 検出・追跡する顔の上限。バックエンドの検証とフロントの追跡で同じ値を使う。
export type MaxFaceDetectFaces = 8;

// 顔認識ON時にサーバーから各端末へ送るストリーム1バッファ（送信用の形）。
export type FaceDetectStreamBufferType = {
  source: string;
  audio: ArrayBuffer;
  video?: string;
  bufferSize: number;
  duration?: number;
  sampleRate: number;
  glitch: boolean;
  filter?: filterStateType;
};
