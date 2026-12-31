// VIDEORECORD / VIDEOPLAYBACK で扱うコンテナ。
export type VideoRecordContainerType = "webm" | "ogg";

// Redis キューに蓄積する1チャンク。
export type VideoRecordChunkType = {
  id: string;
  container: VideoRecordContainerType;
  mimeType: string;
  blob: ArrayBuffer;
  from: string;
  createdAt: number;
  durationMs: number;
};

// クライアントから `videoRecordFromClient` で送られる録画チャンク。
export type VideoRecordUploadDataType = {
  sessionId: string;
  seq: number;
  durationMs: number;
  container: VideoRecordContainerType;
  mimeType: string;
  blob: ArrayBuffer;
};

// クライアントが録画ループを終了したときの通知。
export type VideoRecordDoneDataType = {
  sessionId: string;
  reason: "completed" | "error";
};

// `videoPlaybackFromServer` で送る再生データ。
export type VideoPlaybackDataType = {
  playbackId: string;
  chunkId: string;
  clip: VideoRecordChunkType;
  sampleRate: number;
  tile?: boolean;
  key?: string;
  position?: { top: number; left: number; width: number; height: number };
};

// 再生終了をサーバへ知らせる `videoPlaybackEndFromClient` のデータ。
export type VideoPlaybackEndDataType = {
  playbackId: string;
  chunkId: string;
  reason: "ended" | "error";
};
