import { beforeEach, describe, expect, test, vi } from "vitest";
import { redis } from "../../src/redis/client";
import { chatsRedis } from "../../src/redis/streamsRedis";
import {
  getLatestChatSnapshot,
  JPEG_DATA_URL_PREFIX,
} from "../../src/removeFaceImage/snapshotRepository";

const makeChat = (video: string, timestamp = 1234) => ({
  source: "CHAT",
  audio: "",
  video,
  bufferSize: 1,
  duration: 1,
  timestamp,
});

describe("chatsRedis.peekLatest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("chats の末尾を画像データを消費せず取得する", async () => {
    vi.mocked(redis.lindex).mockResolvedValue(
      JSON.stringify(makeChat(`${JPEG_DATA_URL_PREFIX}abc`)),
    );

    const latest = await chatsRedis.peekLatest();

    expect(redis.lindex).toHaveBeenCalledWith("chats", -1);
    expect(latest?.video).toBe(`${JPEG_DATA_URL_PREFIX}abc`);
  });
});

describe("getLatestChatSnapshot", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test("最新チャットの JPEG Data URL から Base64 と時刻を返す", async () => {
    vi.spyOn(chatsRedis, "peekLatest").mockResolvedValue(
      makeChat(`${JPEG_DATA_URL_PREFIX}aGVsbG8=`, 9876),
    );

    const snapshot = await getLatestChatSnapshot(1024);

    expect(snapshot).toEqual({
      base64: "aGVsbG8=",
      mimeType: "image/jpeg",
      timestamp: 9876,
    });
  });

  test("チャットが空なら SNAPSHOT_NOT_FOUND", async () => {
    vi.spyOn(chatsRedis, "peekLatest").mockResolvedValue(null);

    await expect(getLatestChatSnapshot(1024)).rejects.toMatchObject({
      code: "SNAPSHOT_NOT_FOUND",
      httpStatus: 409,
    });
  });

  test("JPEG Data URL でなければ SNAPSHOT_INVALID", async () => {
    vi.spyOn(chatsRedis, "peekLatest").mockResolvedValue(
      makeChat("data:image/png;base64,aGVsbG8="),
    );

    await expect(getLatestChatSnapshot(1024)).rejects.toMatchObject({
      code: "SNAPSHOT_INVALID",
      httpStatus: 422,
    });
  });

  test("Base64 が上限を超えたら SNAPSHOT_TOO_LARGE", async () => {
    vi.spyOn(chatsRedis, "peekLatest").mockResolvedValue(
      makeChat(`${JPEG_DATA_URL_PREFIX}${"a".repeat(32)}`),
    );

    await expect(getLatestChatSnapshot(16)).rejects.toMatchObject({
      code: "SNAPSHOT_TOO_LARGE",
      httpStatus: 413,
    });
  });
});
