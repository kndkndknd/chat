// VIDEOCHAT で保存を許可するコンテナ。
export type VideoChatContainerType = "webm" | "ogg";

// 1クリップあたりの録画長の下限・上限 (ms)。
// 下限は 300ms 固定。上限は VIDEOCHAT <min>-<max> で変更可能。
export type VideoChatMinLengthMs = 300;
export type VideoChatMaxLengthMs = number;

// Redis のキューと端末間の中継で扱うクリップ。
export type VideoChatClipType = {
  container: VideoChatContainerType;
  mimeType: string;
  blob: ArrayBuffer;
  from?: string;
  createdAt?: number;
};

// クライアントから `videoChatFromClient` で送られるアップロード。
export type VideoChatUploadDataType = {
  sessionId: string;
  container: VideoChatContainerType;
  mimeType: string;
  blob: ArrayBuffer;
};

// Tab5 向け VIDEOCHAT ブリッジ (MJPEG + PCM)。
// frames は JPEG を連結した MJPEG バイナリ、audio は 16kHz mono s16le PCM。
export type VideoChatTab5ClipType = {
  fps: number;
  frames: ArrayBuffer;
  audio?: ArrayBuffer;
};

// サーバーから Tab5 へ `videoChatTab5FromServer` で送る再生・録画要求。
// 録画要求のみ (clip なし) の場合は fps/frames/audio を省略する。
export type VideoChatTab5DownloadType = {
  sessionId: string;
  length?: number;
  maxLength?: number;
  record?: boolean;
  sampleRate?: number;
  fps?: number;
  frames?: ArrayBuffer;
  audio?: ArrayBuffer;
};

// Tab5 から `videoChatTab5FromClient` で送られる録画アップロード。
export type VideoChatTab5UploadDataType = VideoChatTab5ClipType & {
  sessionId: string;
  length: number;
};
