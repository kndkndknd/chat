import { redis } from "./client";

// 保存を許可するコンテナ。クライアントから届く container を Redis キーへ
// そのまま使わないよう whitelist で検証する。
export const VIDEO_CHAT_CONTAINERS = ["webm", "ogg"] as const;
export type VideoChatContainer = (typeof VIDEO_CHAT_CONTAINERS)[number];

export const isVideoChatContainer = (
  container: string,
): container is VideoChatContainer =>
  (VIDEO_CHAT_CONTAINERS as readonly string[]).includes(container);

// 1 秒 (最大 1000ms) 録画を想定した blob サイズ上限。
export const MAX_VIDEO_CHAT_BYTES = 32 * 1024 * 1024;

export const VIDEO_CHAT_QUEUE_KEY = "videoChats";
export const VIDEO_CHAT_QUEUE_MAX_LENGTH = 10;

export type VideoChatClip = {
  container: VideoChatContainer;
  mimeType: string;
  blob: ArrayBuffer;
  from?: string;
  createdAt?: number;
};

export const serializeVideoChatClip = (clip: VideoChatClip): string => {
  const blobB64 = Buffer.from(clip.blob).toString("base64");
  return JSON.stringify({
    container: clip.container,
    mimeType: clip.mimeType,
    blob: blobB64,
    from: clip.from,
    createdAt: clip.createdAt,
  });
};

export const deserializeVideoChatClip = (raw: string): VideoChatClip => {
  const obj = JSON.parse(raw);
  const buf = Buffer.from(obj.blob, "base64");
  // Buffer.from(string, "base64") は Node の内部プールからスライスを返すことが
  // あるため、実データ範囲のみを切り出して返す (videoBufferStore と同じ理由)。
  return {
    container: obj.container,
    mimeType: obj.mimeType,
    blob: buf.buffer.slice(
      buf.byteOffset,
      buf.byteOffset + buf.byteLength,
    ) as ArrayBuffer,
    from: obj.from,
    createdAt: obj.createdAt,
  };
};

export const validateVideoChatClip = (clip: VideoChatClip): void => {
  if (!isVideoChatContainer(clip.container)) {
    throw new Error(`invalid video chat container: ${clip.container}`);
  }
  if (clip.blob.byteLength === 0) {
    throw new Error("video chat clip is empty");
  }
  if (clip.blob.byteLength > MAX_VIDEO_CHAT_BYTES) {
    throw new Error(
      `video chat clip too large: ${clip.blob.byteLength} bytes (max ${MAX_VIDEO_CHAT_BYTES})`,
    );
  }
};

/**
 * キュー末尾へ追加する。上限に達している場合は追加せず false を返す。
 * 呼び出し元 (media/videoChat) で直列化しているため、llen → rpush の間に
 * 同じプロセス内の別処理が割り込むことはない。
 */
export const pushVideoChatClip = async (
  clip: VideoChatClip,
): Promise<boolean> => {
  validateVideoChatClip(clip);
  const length = await redis.llen(VIDEO_CHAT_QUEUE_KEY);
  if (length >= VIDEO_CHAT_QUEUE_MAX_LENGTH) return false;
  await redis.rpush(VIDEO_CHAT_QUEUE_KEY, serializeVideoChatClip(clip));
  return true;
};

// 対象端末がいなかった場合に、取り出した clip を先頭へ戻す。
export const unshiftVideoChatClip = async (
  clip: VideoChatClip,
): Promise<void> => {
  validateVideoChatClip(clip);
  await redis.lpush(VIDEO_CHAT_QUEUE_KEY, serializeVideoChatClip(clip));
};

export const shiftVideoChatClip = async (): Promise<VideoChatClip | null> => {
  const raw = await redis.lpop(VIDEO_CHAT_QUEUE_KEY);
  if (!raw) return null;
  return deserializeVideoChatClip(raw);
};

export const videoChatQueueLength = async (): Promise<number> =>
  redis.llen(VIDEO_CHAT_QUEUE_KEY);

export const clearVideoChatQueue = async (): Promise<void> => {
  await redis.del(VIDEO_CHAT_QUEUE_KEY);
};
