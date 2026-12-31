import { beforeEach, describe, expect, test, vi } from "vitest";
import { redis } from "../../src/redis/client";
import {
  MAX_VIDEO_RECORD_CHUNK_BYTES,
  MAX_VIDEO_RECORD_CHUNKS,
  VIDEO_RECORD_QUEUE_KEY,
  VIDEO_RECORD_TTL_SECONDS,
  appendVideoRecordChunk,
  clearVideoRecordQueue,
  deserializeVideoRecordChunk,
  getVideoRecordQueueLength,
  isVideoRecordContainer,
  requeueVideoRecordChunk,
  serializeVideoRecordChunk,
  shiftVideoRecordChunk,
  validateVideoRecordChunk,
} from "../../src/redis/videoRecordRedis";
import type { VideoRecordChunk } from "../../src/redis/videoRecordRedis";

const makeChunk = (
  bytes: number[] = [1, 2, 3],
  overrides: Partial<VideoRecordChunk> = {},
): VideoRecordChunk => ({
  id: "chunk-1",
  container: "webm",
  mimeType: "video/webm",
  blob: new Uint8Array(bytes).buffer,
  from: "c1",
  createdAt: 123,
  durationMs: 500,
  ...overrides,
});

describe("videoRecordRedis", () => {
  let list: string[];

  beforeEach(async () => {
    vi.clearAllMocks();
    list = [];
    vi.mocked(redis.llen).mockImplementation(async () => list.length);
    vi.mocked(redis.lrange).mockImplementation(async () => [...list]);
    vi.mocked(redis.rpush).mockImplementation(async (_key, value) => {
      list.push(String(value));
      return list.length;
    });
    vi.mocked(redis.lpop).mockImplementation(async () => list.shift() ?? null);
    vi.mocked(redis.del).mockImplementation(async () => {
      const count = list.length;
      list = [];
      return count;
    });
    vi.mocked(redis.expire).mockResolvedValue(1);
    await clearVideoRecordQueue();
    vi.clearAllMocks();
  });

  test("serialize / deserialize でメタデータと blob を復元できる", () => {
    const chunk = makeChunk([1, 2, 3, 4], { id: "id-9", durationMs: 1200 });
    const json = serializeVideoRecordChunk(chunk);
    const parsed = JSON.parse(json);
    expect(parsed.blob).toBe(Buffer.from([1, 2, 3, 4]).toString("base64"));

    const restored = deserializeVideoRecordChunk(json);
    expect(restored.id).toBe("id-9");
    expect(restored.container).toBe("webm");
    expect(restored.mimeType).toBe("video/webm");
    expect(restored.from).toBe("c1");
    expect(restored.createdAt).toBe(123);
    expect(restored.durationMs).toBe(1200);
    expect(new Uint8Array(restored.blob)).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  test("container を whitelist で検証し、空 blob や上限超過を拒否する", () => {
    expect(isVideoRecordContainer("webm")).toBe(true);
    expect(isVideoRecordContainer("ogg")).toBe(true);
    expect(isVideoRecordContainer("mp4")).toBe(false);

    expect(() =>
      validateVideoRecordChunk(makeChunk([], { blob: new ArrayBuffer(0) })),
    ).toThrow("empty");
    expect(() =>
      validateVideoRecordChunk(
        makeChunk([], {
          blob: new ArrayBuffer(MAX_VIDEO_RECORD_CHUNK_BYTES + 1),
        }),
      ),
    ).toThrow("too large");
  });

  test("append → shift は FIFO 順で、TTL を設定する", async () => {
    const first = makeChunk([1], { id: "first" });
    const second = makeChunk([2], { id: "second" });
    await appendVideoRecordChunk(first);
    await appendVideoRecordChunk(second);

    expect(redis.expire).toHaveBeenCalledWith(
      VIDEO_RECORD_QUEUE_KEY,
      VIDEO_RECORD_TTL_SECONDS,
    );
    expect(await getVideoRecordQueueLength()).toBe(2);
    expect((await shiftVideoRecordChunk())?.id).toBe("first");
    expect((await shiftVideoRecordChunk())?.id).toBe("second");
    expect(await shiftVideoRecordChunk()).toBeNull();
  });

  test("requeue は末尾へ戻し、TTL を再設定する", async () => {
    await appendVideoRecordChunk(makeChunk([1], { id: "a" }));
    await appendVideoRecordChunk(makeChunk([2], { id: "b" }));
    const popped = await shiftVideoRecordChunk();
    vi.mocked(redis.expire).mockClear();
    await requeueVideoRecordChunk(popped!);

    expect(list.map((raw) => JSON.parse(raw).id)).toEqual(["b", "a"]);
    expect(redis.expire).toHaveBeenCalledWith(
      VIDEO_RECORD_QUEUE_KEY,
      VIDEO_RECORD_TTL_SECONDS,
    );
  });

  test("件数上限を超えると最も古いチャンクから削除する", async () => {
    for (let i = 0; i < MAX_VIDEO_RECORD_CHUNKS + 2; i++) {
      await appendVideoRecordChunk(makeChunk([i % 250], { id: `c${i}` }));
    }
    expect(list).toHaveLength(MAX_VIDEO_RECORD_CHUNKS);
    expect((await shiftVideoRecordChunk())?.id).toBe("c2");
  });

  test("破損エントリは読み飛ばす", async () => {
    await appendVideoRecordChunk(makeChunk([1], { id: "ok" }));
    list.unshift("{broken");
    expect((await shiftVideoRecordChunk())?.id).toBe("ok");
    expect(await shiftVideoRecordChunk()).toBeNull();
  });

  test("clearVideoRecordQueue はキューを削除する", async () => {
    await appendVideoRecordChunk(makeChunk());
    await clearVideoRecordQueue();
    expect(redis.del).toHaveBeenCalledWith(VIDEO_RECORD_QUEUE_KEY);
    expect(list).toHaveLength(0);
    expect(await getVideoRecordQueueLength()).toBe(0);
  });
});
