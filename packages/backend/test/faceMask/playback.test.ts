import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  JPEG_DATA_URL_PREFIX,
  startFaceMaskPlayback,
  type FaceMaskPlaybackDeps,
} from "../../src/faceMask/playback";
import { isFaceMaskRunning, setFaceMaskRunning } from "../../src/faceMask/state";
import { RemoveFaceImageError } from "../../src/removeFaceImage/errors";

type Entry = Record<string, unknown> | string | null;

const makeDeps = (
  entries: Entry[],
  overrides: Partial<FaceMaskPlaybackDeps> = {},
): FaceMaskPlaybackDeps => ({
  ensureReady: vi.fn(async () => undefined),
  stopPlayback: vi.fn(),
  getLength: vi.fn(async () => entries.length),
  getRaw: vi.fn(async (_name: string, index: number) => {
    const entry = entries[index];
    if (entry === null || entry === undefined) return null;
    return typeof entry === "string" ? entry : JSON.stringify(entry);
  }),
  setMaskedVideo: vi.fn(async () => undefined),
  maskImage: vi.fn(async ({ base64 }) => ({
    requestId: "test",
    base64: `masked-${base64}`,
    mimeType: "image/jpeg" as const,
    width: 100,
    height: 50,
    facesDetected: 1,
    processingMs: 1,
    warnings: [],
  })),
  emit: vi.fn(),
  now: vi.fn(() => 1000),
  ...overrides,
});

const jpeg = (body: string) => `${JPEG_DATA_URL_PREFIX}${body}`;

describe("startFaceMaskPlayback", () => {
  beforeEach(() => {
    setFaceMaskRunning(false);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    setFaceMaskRunning(false);
    vi.restoreAllMocks();
  });

  test("未マスクのフレームだけを置換し、空と処理済みをスキップする", async () => {
    const entries: Entry[] = [
      { video: jpeg("AAA") },
      { video: jpeg("BBB"), faceMasked: true },
      { video: "" },
      { audio: "audio-only" },
      { video: jpeg("CCC") },
    ];
    const deps = makeDeps(entries);

    const result = await startFaceMaskPlayback("c1", deps);

    expect(deps.ensureReady).toHaveBeenCalledTimes(1);
    expect(deps.stopPlayback).toHaveBeenCalledTimes(1);
    expect(deps.setMaskedVideo).toHaveBeenCalledWith(
      "PLAYBACK",
      0,
      jpeg("masked-AAA"),
    );
    expect(deps.setMaskedVideo).toHaveBeenCalledWith(
      "PLAYBACK",
      4,
      jpeg("masked-CCC"),
    );
    expect(deps.maskImage).toHaveBeenCalledTimes(2);
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK DONE", true);
    expect(result).toMatchObject({
      total: 5,
      masked: 2,
      skippedEmpty: 2,
      skippedMasked: 1,
      failed: 0,
    });
    expect(isFaceMaskRunning()).toBe(false);
  });

  test("バッファが0件でも DONE を返す", async () => {
    const deps = makeDeps([]);

    const result = await startFaceMaskPlayback("c1", deps);

    expect(deps.stopPlayback).toHaveBeenCalledTimes(1);
    expect(deps.maskImage).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK DONE", true);
    expect(result).toMatchObject({ total: 0, masked: 0, failed: 0 });
  });

  test("1枚単位のマスク失敗はスキップして DONE を返す", async () => {
    const maskImage = vi
      .fn()
      .mockRejectedValueOnce(new RemoveFaceImageError("DECODE_FAILED", "bad"))
      .mockResolvedValueOnce({
        requestId: "test",
        base64: "masked-CCC",
        mimeType: "image/jpeg",
        width: 100,
        height: 50,
        facesDetected: 1,
        processingMs: 1,
        warnings: [],
      });
    const deps = makeDeps(
      [{ video: jpeg("AAA") }, { video: jpeg("CCC") }],
      { maskImage },
    );

    const result = await startFaceMaskPlayback("c1", deps);

    expect(deps.setMaskedVideo).toHaveBeenCalledTimes(1);
    expect(deps.setMaskedVideo).toHaveBeenCalledWith(
      "PLAYBACK",
      1,
      jpeg("masked-CCC"),
    );
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK DONE", true);
    expect(result).toMatchObject({ total: 2, masked: 1, failed: 1 });
  });

  test("サービス自体が使えなくなった場合は停止して ERROR を返す", async () => {
    const deps = makeDeps(
      [{ video: jpeg("AAA") }, { video: jpeg("BBB") }],
      {
        maskImage: vi.fn(async () => {
          throw new RemoveFaceImageError("BINARY_NOT_FOUND", "missing");
        }),
      },
    );

    const result = await startFaceMaskPlayback("c1", deps);

    expect(result).toBeNull();
    expect(deps.setMaskedVideo).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR BINARY_NOT_FOUND",
      true,
    );
    expect(deps.emit).not.toHaveBeenCalledWith("FACEMASK DONE", true);
  });

  test("ensureReady の失敗は再生を止めずに ERROR を返す", async () => {
    const deps = makeDeps([], {
      ensureReady: vi.fn(async () => {
        throw new RemoveFaceImageError("DISABLED", "disabled");
      }),
    });

    const result = await startFaceMaskPlayback("c1", deps);

    expect(result).toBeNull();
    expect(deps.stopPlayback).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK ERROR DISABLED", true);
    expect(isFaceMaskRunning()).toBe(false);
  });

  test("非JPEGフレームは停止して ERROR を返す", async () => {
    const deps = makeDeps([{ video: "data:image/png;base64,AAA" }]);

    const result = await startFaceMaskPlayback("c1", deps);

    expect(result).toBeNull();
    expect(deps.maskImage).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR 0 UNSUPPORTED_VIDEO",
      true,
    );
  });

  test("JSON破損と Redis エラーは停止して ERROR を返す", async () => {
    const invalidJsonDeps = makeDeps(["not-json"]);
    await expect(startFaceMaskPlayback("c1", invalidJsonDeps)).resolves.toBeNull();
    expect(invalidJsonDeps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR 0 INVALID_JSON",
      true,
    );

    const invalidEntryDeps = makeDeps(["[]"]);
    await expect(startFaceMaskPlayback("c1", invalidEntryDeps)).resolves.toBeNull();
    expect(invalidEntryDeps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR 0 INVALID_ENTRY",
      true,
    );

    const redisErrorDeps = makeDeps([], {
      getRaw: vi.fn(async () => {
        throw new Error("redis down");
      }),
      getLength: vi.fn(async () => 1),
    });
    await expect(startFaceMaskPlayback("c1", redisErrorDeps)).resolves.toBeNull();
    expect(redisErrorDeps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR 0 REDIS_ERROR",
      true,
    );
  });

  test("LSET 失敗は停止して ERROR を返す", async () => {
    const deps = makeDeps([{ video: jpeg("AAA") }], {
      setMaskedVideo: vi.fn(async () => {
        throw new Error("lset failed");
      }),
    });

    await expect(startFaceMaskPlayback("c1", deps)).resolves.toBeNull();
    expect(deps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR 0 REDIS_ERROR",
      true,
    );
    expect(deps.emit).not.toHaveBeenCalledWith("FACEMASK DONE", true);
  });

  test("実行中の再入力は BUSY を返し、ジョブを開始しない", async () => {
    setFaceMaskRunning(true);
    const deps = makeDeps([]);

    const result = await startFaceMaskPlayback("c1", deps);

    expect(result).toBeNull();
    expect(deps.ensureReady).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK BUSY", true, "c1");
    expect(isFaceMaskRunning()).toBe(true);
  });
});
