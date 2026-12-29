// 顔検出中に chatWorklet が保持する最新1チャンク（chat用）。
// happy 表情の検出端末でローカル再生するために使う。
export const faceDetectChatBuffer: {
  audio: ArrayBuffer | null;
  video: string | null;
} = {
  audio: null,
  video: null,
};
