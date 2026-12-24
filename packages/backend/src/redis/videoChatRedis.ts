import { redis } from "./client";
import { normalizeVideoChatSampleRate } from "../media/videoChatSampleRate";
import type {
  VideoChatClipType,
  VideoChatContainerType,
} from "../../../../types";

// 保存を許可するコンテナ。クライアントから届く container を Redis キーへ
// そのまま使わないよう whitelist で検証する。
export const VIDEO_CHAT_CONTAINERS: readonly VideoChatContainerType[] = [
  "webm",
  "ogg",
];
export type VideoChatContainer = VideoChatContainerType;

export const isVideoChatContainer = (
  container: string,
): container is VideoChatContainer =>
  (VIDEO_CHAT_CONTAINERS as readonly string[]).includes(container);

// 1 秒 (最大 1000ms) 録画を想定した blob サイズ上限。
export const MAX_VIDEO_CHAT_BYTES = 32 * 1024 * 1024;

export const VIDEO_CHAT_QUEUE_KEY = "videoChats";

export type VideoChatClip = VideoChatClipType;

export const serializeVideoChatClip = (clip: VideoChatClip): string => {
  const blobB64 = Buffer.from(clip.blob).toString("base64");
  const sampleRate = normalizeVideoChatSampleRate(clip.sampleRate);
  return JSON.stringify({
    container: clip.container,
    mimeType: clip.mimeType,
    blob: blobB64,
    ...(sampleRate !== undefined ? { sampleRate } : {}),
    from: clip.from,
    createdAt: clip.createdAt,
  });
};

export const deserializeVideoChatClip = (raw: string): VideoChatClip => {
  const obj = JSON.parse(raw);
  const buf = Buffer.from(obj.blob, "base64");
  const sampleRate = normalizeVideoChatSampleRate(obj.sampleRate);
  // Buffer.from(string, "base64") は Node の内部プールからスライスを返すことが
  // あるため、実データ範囲のみを切り出して返す (videoBufferStore と同じ理由)。
  return {
    container: obj.container,
    mimeType: obj.mimeType,
    blob: buf.buffer.slice(
      buf.byteOffset,
      buf.byteOffset + buf.byteLength,
    ) as ArrayBuffer,
    ...(sampleRate !== undefined ? { sampleRate } : {}),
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
 * キュー末尾へ追加する。
 * 呼び出し元 (media/videoChat) は直列化されたタスク内で push の直後に shift する
 * ため、キューに複数本が溜まることは通常なく、上限判定は設けない。
 */
export const pushVideoChatClip = async (
  clip: VideoChatClip,
): Promise<void> => {
  validateVideoChatClip(clip);
  await redis.rpush(VIDEO_CHAT_QUEUE_KEY, serializeVideoChatClip(clip));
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

export const clearVideoChatQueue = async (): Promise<void> => {
  await redis.del(VIDEO_CHAT_QUEUE_KEY);
};
