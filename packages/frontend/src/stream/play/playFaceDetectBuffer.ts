import { contextState, faceDetectChatBuffer } from "../../state";
import { streamPlay } from "./streamPlay";

// happy 表情の検出時に、顔検出中へ保持している最新の chat 用1チャンクを再生する。
export const playFaceDetectBuffer = (): void => {
  const audio = faceDetectChatBuffer.audio;
  if (!audio || audio.byteLength === 0) {
    return;
  }

  const bufferSize = audio.byteLength / Float32Array.BYTES_PER_ELEMENT;
  const sampleRate = contextState.audioContext?.sampleRate ?? 44100;
  streamPlay("CHAT", {
    audio: new Float32Array(audio),
    sampleRate,
    glitch: false,
    bufferSize,
    video: faceDetectChatBuffer.video ?? undefined,
    source: "CHAT",
  });
};
