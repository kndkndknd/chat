import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  JPEG_DATA_URL_PREFIX,
  startFaceMaskStream,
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
  isStreamUploading: vi.fn(() => false),
  isStreamAvailable: vi.fn(async () => true),
  stopStream: vi.fn(),
  getLength: vi.fn(async () => entries.length),
  getRaw: vi.fn(async (_name: string, index: number) => {
    const entry = entries[index];
    if (entry === null || entry === undefined) return null;
    return typeof entry === "string" ? entry : JSON.stringify(entry);
  }),
  setMaskedVideo: vi.fn(async () => undefined),
  registerMaskedStream: vi.fn(async () => undefined),
  mask: vi.fn(async ({ base64 }) => ({
    masked: true,
    imageBase64: `masked-${base64}`,
    facesDetected: 1,
    processingMs: 1,
    width: 100,
    height: 50,
  })),
  emit: vi.fn(),
  now: vi.fn(() => 1000),
  ...overrides,
});

const jpeg = (body: string) => `${JPEG_DATA_URL_PREFIX}${body}`;

describe("startFaceMaskStream PLAYBACK", () => {
  beforeEach(() => {
    setFaceMaskRunning(false);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    setFaceMaskRunning(false);
    vi.restoreAllMocks();
  });

  test("未マスクのフレームだけを別データとして保存し、空と処理済みをスキップする", async () => {
    const entries: Entry[] = [
      { video: jpeg("AAA") },
      { video: jpeg("BBB"), faceMasked: true },
      { video: "" },
      { audio: "audio-only" },
      { video: jpeg("CCC") },
    ];
    const deps = makeDeps(entries);

    const result = await startFaceMaskStream("PLAYBACK", "c1", deps);

    expect(deps.ensureReady).toHaveBeenCalledTimes(1);
    expect(deps.registerMaskedStream).toHaveBeenCalledWith("PLAYBACK");
    expect(deps.stopStream).toHaveBeenCalledWith("PLAYBACK");
    expect(deps.setMaskedVideo).toHaveBeenCalledWith(
      "PLAYBACK",
      0,
      jpeg("masked-AAA"),
      "masked",
    );
    expect(deps.setMaskedVideo).toHaveBeenCalledWith(
      "PLAYBACK",
      4,
      jpeg("masked-CCC"),
      "masked",
    );
    expect(deps.mask).toHaveBeenCalledTimes(2);
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK DONE", true);
    expect(result).toMatchObject({
      total: 5,
      masked: 2,
      noFace: 0,
      skippedEmpty: 2,
      skippedMasked: 1,
      failed: 0,
    });
    expect(isFaceMaskRunning()).toBe(false);
  });

  test("バッファが0件でも DONE を返す", async () => {
    const deps = makeDeps([]);

    const result = await startFaceMaskStream("PLAYBACK", "c1", deps);

    expect(deps.stopStream).toHaveBeenCalledWith("PLAYBACK");
    expect(deps.mask).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK DONE", true);
    expect(result).toMatchObject({ total: 0, masked: 0, noFace: 0, failed: 0 });
  });

  test("UPLOADで追加された動的ストリームを対象にできる", async () => {
    const deps = makeDeps([{ video: jpeg("AAA") }]);

    const result = await startFaceMaskStream("MY_UPLOAD", "c1", deps);

    expect(deps.isStreamAvailable).toHaveBeenCalledWith("MY_UPLOAD");
    expect(deps.stopStream).toHaveBeenCalledWith("MY_UPLOAD");
    expect(deps.getLength).toHaveBeenCalledWith("MY_UPLOAD");
    expect(deps.getRaw).toHaveBeenCalledWith("MY_UPLOAD", 0);
    expect(deps.setMaskedVideo).toHaveBeenCalledWith(
      "MY_UPLOAD",
      0,
      jpeg("masked-AAA"),
      "masked",
    );
    expect(result).toMatchObject({ stream: "MY_UPLOAD", masked: 1 });
  });

  test("ストリーム検証中も二重起動しない", async () => {
    let resolveAvailable: (value: boolean) => void = () => undefined;
    const firstDeps = makeDeps([], {
      isStreamAvailable: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            resolveAvailable = resolve;
          }),
      ),
    });
    const first = startFaceMaskStream("MY_UPLOAD", "c1", firstDeps);
    // startFaceMaskStream が running を立てるまで待つ。
    await Promise.resolve();
    const secondDeps = makeDeps([]);

    const second = await startFaceMaskStream("MY_UPLOAD", "c2", secondDeps);

    expect(second).toBeNull();
    expect(secondDeps.emit).toHaveBeenCalledWith(
      "FACEMASK BUSY",
      true,
      "c2",
    );

    resolveAvailable(false);
    await expect(first).resolves.toBeNull();
  });

  test("UPLOAD中のストリームは UPLOAD_IN_PROGRESS", async () => {
    const deps = makeDeps([], {
      isStreamUploading: vi.fn(() => true),
    });

    const result = await startFaceMaskStream("MY_UPLOAD", "c1", deps);

    expect(result).toBeNull();
    expect(deps.stopStream).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR UPLOAD_IN_PROGRESS",
      true,
    );
  });

  test("マスク済みストリーム名は INVALID_STREAM で拒否する", async () => {
    const deps = makeDeps([{ video: jpeg("AAA") }]);

    const result = await startFaceMaskStream("PLAYBACK_MASKED", "c1", deps);

    expect(result).toBeNull();
    expect(deps.registerMaskedStream).not.toHaveBeenCalled();
    expect(deps.stopStream).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR INVALID_STREAM",
      true,
    );
  });

  test("masked stream の登録失敗は REDIS_ERROR", async () => {
    const deps = makeDeps([{ video: jpeg("AAA") }], {
      registerMaskedStream: vi.fn(async () => {
        throw new Error("redis down");
      }),
    });

    const result = await startFaceMaskStream("PLAYBACK", "c1", deps);

    expect(result).toBeNull();
    expect(deps.stopStream).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR REDIS_ERROR",
      true,
    );
  });

  test("未知のストリームは INVALID_STREAM", async () => {
    const deps = makeDeps([], {
      isStreamAvailable: vi.fn(async () => false),
    });

    const result = await startFaceMaskStream("UNKNOWN", "c1", deps);

    expect(result).toBeNull();
    expect(deps.stopStream).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR INVALID_STREAM",
      true,
    );
  });

  test("ストリーム確認のRedisエラーは REDIS_ERROR", async () => {
    const deps = makeDeps([], {
      isStreamAvailable: vi.fn(async () => {
        throw new Error("redis down");
      }),
    });

    const result = await startFaceMaskStream("MY_UPLOAD", "c1", deps);

    expect(result).toBeNull();
    expect(deps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR REDIS_ERROR",
      true,
    );
  });

  test("TIMELAPSEストリームを対象にできる", async () => {
    const deps = makeDeps([{ video: jpeg("AAA") }]);

    const result = await startFaceMaskStream("TIMELAPSE", "c1", deps);

    expect(deps.stopStream).toHaveBeenCalledWith("TIMELAPSE");
    expect(deps.getLength).toHaveBeenCalledWith("TIMELAPSE");
    expect(deps.getRaw).toHaveBeenCalledWith("TIMELAPSE", 0);
    expect(deps.setMaskedVideo).toHaveBeenCalledWith(
      "TIMELAPSE",
      0,
      jpeg("masked-AAA"),
      "masked",
    );
    expect(result).toMatchObject({
      stream: "TIMELAPSE",
      total: 1,
      masked: 1,
      failed: 0,
    });
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK DONE", true);
  });

  test("顔0件は画像を変更せず no_face を記録する", async () => {
    const deps = makeDeps([{ video: jpeg("AAA") }], {
      mask: vi.fn(async () => ({
        masked: false,
        facesDetected: 0,
        processingMs: 1,
      })),
    });

    const result = await startFaceMaskStream("PLAYBACK", "c1", deps);

    expect(deps.setMaskedVideo).toHaveBeenCalledWith(
      "PLAYBACK",
      0,
      null,
      "no_face",
    );
    expect(result).toMatchObject({
      total: 1,
      masked: 0,
      noFace: 1,
      failed: 0,
    });
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK DONE", true);
  });

  test("顔検出だがマスク画像が無い場合は処理済みにしない", async () => {
    const deps = makeDeps([{ video: jpeg("AAA") }], {
      mask: vi.fn(async () => ({
        masked: false,
        facesDetected: 1,
        processingMs: 1,
      })),
    });

    const result = await startFaceMaskStream("PLAYBACK", "c1", deps);

    expect(deps.setMaskedVideo).not.toHaveBeenCalled();
    expect(result).toMatchObject({ masked: 0, noFace: 0, failed: 1 });
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK DONE", true);
  });

  test("1枚単位のマスク失敗はスキップして DONE を返す", async () => {
    const mask = vi
      .fn()
      .mockRejectedValueOnce(new RemoveFaceImageError("DECODE_FAILED", "bad"))
      .mockResolvedValueOnce({
        masked: true,
        imageBase64: "masked-CCC",
        facesDetected: 1,
        processingMs: 1,
        width: 100,
        height: 50,
      });
    const deps = makeDeps(
      [{ video: jpeg("AAA") }, { video: jpeg("CCC") }],
      { mask },
    );

    const result = await startFaceMaskStream("PLAYBACK", "c1", deps);

    expect(deps.setMaskedVideo).toHaveBeenCalledTimes(1);
    expect(deps.setMaskedVideo).toHaveBeenCalledWith(
      "PLAYBACK",
      1,
      jpeg("masked-CCC"),
      "masked",
    );
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK DONE", true);
    expect(result).toMatchObject({ total: 2, masked: 1, failed: 1 });
  });

  test("サービス自体が使えなくなった場合は停止して ERROR を返す", async () => {
    const deps = makeDeps(
      [{ video: jpeg("AAA") }, { video: jpeg("BBB") }],
      {
        mask: vi.fn(async () => {
          throw new RemoveFaceImageError("BINARY_NOT_FOUND", "missing");
        }),
      },
    );

    const result = await startFaceMaskStream("PLAYBACK", "c1", deps);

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

    const result = await startFaceMaskStream("PLAYBACK", "c1", deps);

    expect(result).toBeNull();
    expect(deps.stopStream).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK ERROR DISABLED", true);
    expect(isFaceMaskRunning()).toBe(false);
  });

  test("非JPEGフレームは停止して ERROR を返す", async () => {
    const deps = makeDeps([{ video: "data:image/png;base64,AAA" }]);

    const result = await startFaceMaskStream("PLAYBACK", "c1", deps);

    expect(result).toBeNull();
    expect(deps.mask).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR 0 UNSUPPORTED_VIDEO",
      true,
    );
  });

  test("JSON破損と Redis エラーは停止して ERROR を返す", async () => {
    const invalidJsonDeps = makeDeps(["not-json"]);
    await expect(startFaceMaskStream("PLAYBACK", "c1", invalidJsonDeps)).resolves.toBeNull();
    expect(invalidJsonDeps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR 0 INVALID_JSON",
      true,
    );

    const invalidEntryDeps = makeDeps(["[]"]);
    await expect(startFaceMaskStream("PLAYBACK", "c1", invalidEntryDeps)).resolves.toBeNull();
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
    await expect(startFaceMaskStream("PLAYBACK", "c1", redisErrorDeps)).resolves.toBeNull();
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

    await expect(startFaceMaskStream("PLAYBACK", "c1", deps)).resolves.toBeNull();
    expect(deps.emit).toHaveBeenCalledWith(
      "FACEMASK ERROR 0 REDIS_ERROR",
      true,
    );
    expect(deps.emit).not.toHaveBeenCalledWith("FACEMASK DONE", true);
  });

  test("実行中の再入力は BUSY を返し、ジョブを開始しない", async () => {
    setFaceMaskRunning(true);
    const deps = makeDeps([]);

    const result = await startFaceMaskStream("PLAYBACK", "c1", deps);

    expect(result).toBeNull();
    expect(deps.ensureReady).not.toHaveBeenCalled();
    expect(deps.emit).toHaveBeenCalledWith("FACEMASK BUSY", true, "c1");
    expect(isFaceMaskRunning()).toBe(true);
  });
});
