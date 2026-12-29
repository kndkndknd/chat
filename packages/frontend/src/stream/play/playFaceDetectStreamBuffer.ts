import { faceDetectStreamBuffers } from "../../state";
import { streamPlay } from "./streamPlay";

// fearful / surprised 表情の検出時に、サーバーでランダム選択された
// ストリーム（未指定時は端末側でランダム選択）の保存バッファを再生する。
export const playFaceDetectStreamBuffer = (source?: string): void => {
  const sources = Object.keys(faceDetectStreamBuffers);
  if (sources.length === 0) {
    return;
  }

  const selected =
    source ?? sources[Math.floor(Math.random() * sources.length)];
  const buffer = faceDetectStreamBuffers[selected];
  if (!buffer) {
    return;
  }

  void streamPlay("STREAM", buffer);
};
