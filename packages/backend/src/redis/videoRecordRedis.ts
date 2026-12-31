import { redis } from "./client";
import type {
  VideoRecordChunkType,
  VideoRecordContainerType,
} from "../../../../types";

// 保存を許可するコンテナ。クライアントから届く container を Redis キーへ
// そのまま使わないよう whitelist で検証する。
export const VIDEO_RECORD_CONTAINERS: readonly VideoRecordContainerType[] = [
  "webm",
  "ogg",
];
export type VideoRecordContainer = VideoRecordContainerType;

export const isVideoRecordContainer = (
  container: string,
): container is VideoRecordContainer =>
  (VIDEO_RECORD_CONTAINERS as readonly string[]).includes(container);

// 1.5 秒の短い録画チャンクを想定したサイズ上限。
export const MAX_VIDEO_RECORD_CHUNK_BYTES = 4 * 1024 * 1024;
// Redis キューの容量上限。超過時は最も古いチャンクから削除する。
export const MAX_VIDEO_RECORD_CHUNKS = 300;
export const MAX_VIDEO_RECORD_TOTAL_BYTES = 256 * 1024 * 1024;
// 録画追記・再生による更新が無い状態でのキュー失効時間。
export const VIDEO_RECORD_TTL_SECONDS = 24 * 60 * 60;

export const VIDEO_RECORD_QUEUE_KEY = "videoRecords";
// 容量計算用の件数・合計バイト数キャッシュ。キューと同時に失効させる。
const VIDEO_RECORD_STATS_KEY = "videoRecords:stats";

export type VideoRecordChunk = VideoRecordChunkType;

export const serializeVideoRecordChunk = (chunk: VideoRecordChunk): string => {
  const blobB64 = Buffer.from(chunk.blob).toString("base64");
  return JSON.stringify({
    id: chunk.id,
    container: chunk.container,
    mimeType: chunk.mimeType,
    blob: blobB64,
    from: chunk.from,
    createdAt: chunk.createdAt,
    durationMs: chunk.durationMs,
  });
};

export const deserializeVideoRecordChunk = (raw: string): VideoRecordChunk => {
  const obj = JSON.parse(raw);
  const buf = Buffer.from(obj.blob, "base64");
  // Buffer.from(string, "base64") は Node の内部プールからスライスを返すことが
  // あるため、実データ範囲のみを切り出して返す (videoChatRedis と同じ理由)。
  return {
    id: obj.id,
    container: obj.container,
    mimeType: obj.mimeType,
    blob: buf.buffer.slice(
      buf.byteOffset,
      buf.byteOffset + buf.byteLength,
    ) as ArrayBuffer,
    from: obj.from,
    createdAt: obj.createdAt,
    durationMs: obj.durationMs,
  };
};

export const validateVideoRecordChunk = (chunk: VideoRecordChunk): void => {
  if (!isVideoRecordContainer(chunk.container)) {
    throw new Error(`invalid video record container: ${chunk.container}`);
  }
  if (chunk.blob.byteLength === 0) {
    throw new Error("video record chunk is empty");
  }
  if (chunk.blob.byteLength > MAX_VIDEO_RECORD_CHUNK_BYTES) {
    throw new Error(
      `video record chunk too large: ${chunk.blob.byteLength} bytes (max ${MAX_VIDEO_RECORD_CHUNK_BYTES})`,
    );
  }
};

// キュー操作は、チャンクの追記・取り出し・戻しが並行しても
// 容量計算とキュー内容が食い違わないよう直列化する。
let queueChain: Promise<void> = Promise.resolve();

const enqueueQueueTask = <T>(task: () => Promise<T>): Promise<T> => {
  const run = queueChain.then(task);
  queueChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
};

// 容量判定用のキャッシュ。初回操作時に Redis の現在内容から復元する。
let cachedCount: number | null = null;
let cachedBytes = 0;

const parseBlobBytes = (raw: string): number => {
  try {
    const chunk = deserializeVideoRecordChunk(raw);
    return chunk.blob.byteLength;
  } catch {
    return 0;
  }
};

const saveQueueStatsLocked = async (): Promise<void> => {
  cachedCount = cachedCount ?? 0;
  await redis.set(
    VIDEO_RECORD_STATS_KEY,
    JSON.stringify({ count: cachedCount, bytes: cachedBytes }),
  );
  await redis.expire(VIDEO_RECORD_STATS_KEY, VIDEO_RECORD_TTL_SECONDS);
};

const ensureQueueStatsLocked = async (): Promise<void> => {
  if (cachedCount !== null) return;

  // キューが失効済みなら統計も捨てる (LLEN は O(1))。
  const length = Number(await redis.llen(VIDEO_RECORD_QUEUE_KEY)) || 0;
  if (length === 0) {
    cachedCount = 0;
    cachedBytes = 0;
    return;
  }

  // 再起動後などは保存済み統計を使い、全チャンクの読み直しを避ける。
  const rawStats = await redis.get(VIDEO_RECORD_STATS_KEY);
  if (rawStats) {
    try {
      const parsed = JSON.parse(rawStats);
      if (
        parsed &&
        parsed.count === length &&
        typeof parsed.bytes === "number" &&
        Number.isFinite(parsed.bytes) &&
        parsed.bytes >= 0
      ) {
        cachedCount = length;
        cachedBytes = parsed.bytes;
        return;
      }
    } catch {
      // 破損した統計は無視してキューから再計算する。
    }
  }

  const items = await redis.lrange(VIDEO_RECORD_QUEUE_KEY, 0, -1);
  cachedCount = items.length;
  cachedBytes = 0;
  for (const item of items) {
    cachedBytes += parseBlobBytes(String(item));
  }
  await saveQueueStatsLocked();
};

const trimQueueLocked = async (): Promise<void> => {
  while (
    cachedCount !== null &&
    (cachedCount > MAX_VIDEO_RECORD_CHUNKS ||
      cachedBytes > MAX_VIDEO_RECORD_TOTAL_BYTES)
  ) {
    const raw = await redis.lpop(VIDEO_RECORD_QUEUE_KEY);
    if (!raw) {
      cachedCount = 0;
      cachedBytes = 0;
      return;
    }
    cachedCount = Math.max(0, cachedCount - 1);
    cachedBytes = Math.max(0, cachedBytes - parseBlobBytes(String(raw)));
  }
};

const pushChunkLocked = async (chunk: VideoRecordChunk): Promise<void> => {
  validateVideoRecordChunk(chunk);
  await ensureQueueStatsLocked();
  await redis.rpush(VIDEO_RECORD_QUEUE_KEY, serializeVideoRecordChunk(chunk));
  cachedCount = (cachedCount ?? 0) + 1;
  cachedBytes += chunk.blob.byteLength;
  await trimQueueLocked();
  await redis.expire(VIDEO_RECORD_QUEUE_KEY, VIDEO_RECORD_TTL_SECONDS);
  await saveQueueStatsLocked();
};

/**
 * 録画チャンクをキュー末尾へ追記する。
 * 件数・合計サイズの上限を超えた場合は最も古いチャンクから削除する。
 */
export const appendVideoRecordChunk = (
  chunk: VideoRecordChunk,
): Promise<void> => enqueueQueueTask(() => pushChunkLocked(chunk));

/**
 * 再生済み・再生中断したチャンクをキュー末尾へ戻す。
 * 追記と同様に容量上限を超えた場合は古いチャンクから削除する。
 */
export const requeueVideoRecordChunk = (
  chunk: VideoRecordChunk,
): Promise<void> => enqueueQueueTask(() => pushChunkLocked(chunk));

export const shiftVideoRecordChunk = (): Promise<VideoRecordChunk | null> =>
  enqueueQueueTask(async () => {
    await ensureQueueStatsLocked();
    while (true) {
      const raw = await redis.lpop(VIDEO_RECORD_QUEUE_KEY);
      if (!raw) {
        cachedCount = 0;
        cachedBytes = 0;
        await saveQueueStatsLocked();
        return null;
      }
      cachedCount = Math.max(0, (cachedCount ?? 1) - 1);
      let chunk: VideoRecordChunk;
      try {
        chunk = deserializeVideoRecordChunk(String(raw));
        validateVideoRecordChunk(chunk);
      } catch {
        // 破損したエントリはスキップする。
        continue;
      }
      cachedBytes = Math.max(0, cachedBytes - chunk.blob.byteLength);
      await saveQueueStatsLocked();
      return chunk;
    }
  });

export const getVideoRecordQueueLength = (): Promise<number> =>
  enqueueQueueTask(async () => {
    const length = await redis.llen(VIDEO_RECORD_QUEUE_KEY);
    return Number(length) || 0;
  });

export const clearVideoRecordQueue = (): Promise<void> =>
  enqueueQueueTask(async () => {
    await redis.del(VIDEO_RECORD_QUEUE_KEY);
    await redis.del(VIDEO_RECORD_STATS_KEY);
    cachedCount = 0;
    cachedBytes = 0;
  });
