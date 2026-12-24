// VIDEOCHAT で保存を許可するコンテナ。
export type VideoChatContainerType = "webm" | "ogg";

// 1クリップあたりの録画長の下限・上限 (ms)。
export type VideoChatMinLengthMs = 300;
export type VideoChatMaxLengthMs = 1000;

// Redis のキューと端末間の中継で扱うクリップ。
export type VideoChatClipType = {
  container: VideoChatContainerType;
  mimeType: string;
  blob: ArrayBuffer;
  // 録音元音声トラックのサンプルレート (Hz)。未指定・不正値は 1 倍速で再生する。
  sampleRate?: number;
  from?: string;
  createdAt?: number;
};

// クライアントから `videoChatFromClient` で送られるアップロード。
export type VideoChatUploadDataType = {
  sessionId: string;
  container: VideoChatContainerType;
  mimeType: string;
  blob: ArrayBuffer;
  sampleRate?: number;
};
