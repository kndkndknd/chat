import { beforeEach, describe, expect, test, vi } from "vitest";
import { redis } from "../../src/redis/client";
import { normalizeVideoChatSampleRate } from "../../src/media/videoChatSampleRate";
import {
  MAX_VIDEO_CHAT_BYTES,
  clearVideoChatQueue,
  deserializeVideoChatClip,
  isVideoChatContainer,
  pushVideoChatClip,
  serializeVideoChatClip,
  shiftVideoChatClip,
  unshiftVideoChatClip,
  validateVideoChatClip,
} from "../../src/redis/videoChatRedis";
import type { VideoChatClip } from "../../src/redis/videoChatRedis";

const makeClip = (bytes: number[] = [1, 2, 3]): VideoChatClip => ({
  container: "webm",
  mimeType: "video/webm",
  blob: new Uint8Array(bytes).buffer,
  sampleRate: 48000,
  from: "c1",
  createdAt: 123,
});

describe("videoChatRedis", () => {
  let list: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    list = [];
    vi.mocked(redis.llen).mockImplementation(async () => list.length);
    vi.mocked(redis.rpush).mockImplementation(async (_key, value) => {
      list.push(String(value));
      return list.length;
    });
    vi.mocked(redis.lpush).mockImplementation(async (_key, value) => {
      list.unshift(String(value));
      return list.length;
    });
    vi.mocked(redis.lpop).mockImplementation(async () => list.shift() ?? null);
    vi.mocked(redis.del).mockImplementation(async () => {
      const count = list.length;
      list = [];
      return count;
    });
  });

  test("serialize / deserialize でメタデータと blob を復元できる", () => {
    const clip = makeClip([1, 2, 3, 4]);
    const json = serializeVideoChatClip(clip);
    const parsed = JSON.parse(json);
    expect(parsed.blob).toBe(Buffer.from([1, 2, 3, 4]).toString("base64"));

    const restored = deserializeVideoChatClip(json);
    expect(restored.container).toBe("webm");
    expect(restored.mimeType).toBe("video/webm");
    expect(restored.sampleRate).toBe(48000);
    expect(restored.from).toBe("c1");
    expect(restored.createdAt).toBe(123);
    expect(new Uint8Array(restored.blob)).toEqual(
      new Uint8Array([1, 2, 3, 4]),
    );
  });

  test("不正な sampleRate は undefined として扱う", () => {
    expect(normalizeVideoChatSampleRate(48000)).toBe(48000);
    expect(normalizeVideoChatSampleRate(0)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(-1)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(Number.NaN)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(192001)).toBeUndefined();
    expect(normalizeVideoChatSampleRate("48000")).toBeUndefined();

    const invalidClip = { ...makeClip(), sampleRate: 0 };
    const restored = deserializeVideoChatClip(
      serializeVideoChatClip(invalidClip),
    );
    expect(restored.sampleRate).toBeUndefined();
  });

  test("container を whitelist で検証する", () => {
    expect(isVideoChatContainer("webm")).toBe(true);
    expect(isVideoChatContainer("ogg")).toBe(true);
    expect(isVideoChatContainer("mp4")).toBe(false);
  });

  test("空 blob や上限超過を拒否する", () => {
    expect(() =>
      validateVideoChatClip(findClipWithBlob(new ArrayBuffer(0))),
    ).toThrow("empty");
    expect(() =>
      validateVideoChatClip(
        findClipWithBlob(new ArrayBuffer(MAX_VIDEO_CHAT_BYTES + 1)),
      ),
    ).toThrow("too large");
  });

  test("push → shift は FIFO 順", async () => {
    const first = makeClip([1]);
    const second = makeClip([2]);
    await pushVideoChatClip(first);
    await pushVideoChatClip(second);
    expect(list).toHaveLength(2);
    expect(await shiftVideoChatClip()).toMatchObject({ from: "c1" });
    expect(new Uint8Array((await shiftVideoChatClip())!.blob)).toEqual(
      new Uint8Array([2]),
    );
    expect(await shiftVideoChatClip()).toBeNull();
  });

  test("unshift は先頭へ戻す", async () => {
    const first = makeClip([1]);
    const restored = makeClip([2]);
    await pushVideoChatClip(first);
    await unshiftVideoChatClip(restored);
    expect(new Uint8Array((await shiftVideoChatClip())!.blob)).toEqual(
      new Uint8Array([2]),
    );
    expect(new Uint8Array((await shiftVideoChatClip())!.blob)).toEqual(
      new Uint8Array([1]),
    );
  });

  test("clearVideoChatQueue はキューを削除する", async () => {
    await pushVideoChatClip(makeClip());
    await clearVideoChatQueue();
    expect(redis.del).toHaveBeenCalledWith("videoChats");
    expect(list).toHaveLength(0);
  });
});

const findClipWithBlob = (blob: ArrayBuffer): VideoChatClip => ({
  container: "webm",
  mimeType: "video/webm",
  blob,
});
