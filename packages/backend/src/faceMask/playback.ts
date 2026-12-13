import { streamsRedis } from "../data";
import { stopStream } from "../cmd/splitSpace/stopStream";
import { RemoveFaceImageError } from "../removeFaceImage/errors";
import { removeFaceImageService } from "../removeFaceImage";
import type {
  RemoveFaceImageInput,
  RemoveFaceImageResult,
} from "../removeFaceImage/types";
import { stringEmit } from "../socket/ioEmit";
import { isFaceMaskRunning, setFaceMaskRunning } from "./state";

export const JPEG_DATA_URL_PREFIX = "data:image/jpeg;base64,";

type PlaybackEntry = {
  video?: unknown;
  faceMasked?: unknown;
  [key: string]: unknown;
};

export type FaceMaskPlaybackDeps = {
  ensureReady: () => Promise<void>;
  stopPlayback: () => void;
  getLength: (name: string) => Promise<number>;
  getRaw: (name: string, index: number) => Promise<string | null>;
  setMaskedVideo: (name: string, index: number, video: string) => Promise<void>;
  maskImage: (input: RemoveFaceImageInput) => Promise<RemoveFaceImageResult>;
  emit: (text: string, timeout?: boolean, target?: string) => void;
  now: () => number;
};

export type FaceMaskPlaybackResult = {
  total: number;
  masked: number;
  skippedEmpty: number;
  skippedMasked: number;
  failed: number;
  elapsedMs: number;
};

// 実行中にサービス自体が使えなくなった場合は、残りを続けずに停止する。
// 1枚単位のタイムアウトやデコード失敗はスキップ対象。
const FATAL_SERVICE_CODES = new Set([
  "DISABLED",
  "UNSUPPORTED_PLATFORM",
  "BINARY_NOT_FOUND",
  "BINARY_NOT_EXECUTABLE",
  "PROTOCOL_MISMATCH",
]);

const defaultDeps: FaceMaskPlaybackDeps = {
  ensureReady: () => removeFaceImageService.ensureReady(),
  stopPlayback: () => stopStream("PLAYBACK"),
  getLength: (name) => streamsRedis.getLength(name),
  getRaw: (name, index) => streamsRedis.getRaw(name, index),
  setMaskedVideo: (name, index, video) =>
    streamsRedis.setMaskedVideo(name, index, video),
  maskImage: (input) => removeFaceImageService.maskImage(input),
  emit: (text, timeout, target) => stringEmit(text, timeout, target),
  now: () => Date.now(),
};

class FaceMaskFatalError extends Error {
  readonly code: string;
  readonly index: number | undefined;

  constructor(code: string, index?: number) {
    super(code);
    this.name = "FaceMaskFatalError";
    this.code = code;
    this.index = index;
  }
}

const isFatalServiceError = (error: unknown): error is RemoveFaceImageError =>
  error instanceof RemoveFaceImageError &&
  FATAL_SERVICE_CODES.has(error.code);

const isJpegDataUrl = (value: unknown): value is string =>
  typeof value === "string" &&
  value.startsWith(JPEG_DATA_URL_PREFIX) &&
  value.length > JPEG_DATA_URL_PREFIX.length;

const readTotal = async (deps: FaceMaskPlaybackDeps): Promise<number> => {
  try {
    return await deps.getLength("PLAYBACK");
  } catch {
    throw new FaceMaskFatalError("REDIS_ERROR");
  }
};

const readEntry = async (
  deps: FaceMaskPlaybackDeps,
  index: number,
): Promise<string> => {
  let raw: string | null;
  try {
    raw = await deps.getRaw("PLAYBACK", index);
  } catch {
    throw new FaceMaskFatalError("REDIS_ERROR", index);
  }
  if (raw === null) {
    throw new FaceMaskFatalError("ENTRY_NOT_FOUND", index);
  }
  return raw;
};

/**
 * streams:PLAYBACK:buff の全エントリを順にマスクし、video を置き換える。
 *
 * - 実行開始時の LLEN をスナップショットする
 * - faceMasked: true のエントリはスキップする
 * - video が空ならスキップする
 * - 1枚単位のマスク失敗はスキップし、最後に FACEMASK DONE を送る
 * - 非JPEG、Redisエラー、JSON破損は停止して FACEMASK ERROR を送る
 */
export const startFaceMaskPlayback = async (
  source?: string,
  overrides: Partial<FaceMaskPlaybackDeps> = {},
): Promise<FaceMaskPlaybackResult | null> => {
  const deps: FaceMaskPlaybackDeps = { ...defaultDeps, ...overrides };

  if (isFaceMaskRunning()) {
    deps.emit("FACEMASK BUSY", true, source);
    return null;
  }

  setFaceMaskRunning(true);
  let started = 0;
  let total = 0;
  let masked = 0;
  let skippedEmpty = 0;
  let skippedMasked = 0;
  let failed = 0;

  try {
    started = deps.now();
    // バイナリが使えない場合は再生を止める前に失敗させる。
    await deps.ensureReady();
    deps.stopPlayback();
    total = await readTotal(deps);

    for (let i = 0; i < total; i++) {
      const raw = await readEntry(deps, i);

      let entry: PlaybackEntry;
      try {
        entry = JSON.parse(raw) as PlaybackEntry;
      } catch {
        throw new FaceMaskFatalError("INVALID_JSON", i);
      }
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
        throw new FaceMaskFatalError("INVALID_ENTRY", i);
      }

      if (entry.faceMasked === true) {
        skippedMasked += 1;
        continue;
      }

      const video = entry.video;
      if (video === undefined || video === null || video === "") {
        skippedEmpty += 1;
        continue;
      }
      if (!isJpegDataUrl(video)) {
        throw new FaceMaskFatalError("UNSUPPORTED_VIDEO", i);
      }

      const base64 = video.slice(JPEG_DATA_URL_PREFIX.length);
      let result: RemoveFaceImageResult;
      try {
        result = await deps.maskImage({
          base64,
          mimeType: "image/jpeg",
          requestId: `facemask-${i}`,
        });
      } catch (error) {
        if (isFatalServiceError(error)) {
          throw error;
        }
        failed += 1;
        console.error(`[faceMask] index=${i} mask failed; skipped`, error);
        continue;
      }

      try {
        await deps.setMaskedVideo(
          "PLAYBACK",
          i,
          `${JPEG_DATA_URL_PREFIX}${result.base64}`,
        );
      } catch {
        throw new FaceMaskFatalError("REDIS_ERROR", i);
      }
      masked += 1;
    }

    deps.emit("FACEMASK DONE", true);
    const elapsedMs = deps.now() - started;
    console.log(
      `[faceMask] done total=${total} masked=${masked} ` +
        `skippedEmpty=${skippedEmpty} skippedMasked=${skippedMasked} ` +
        `failed=${failed} elapsedMs=${elapsedMs}`,
    );
    return { total, masked, skippedEmpty, skippedMasked, failed, elapsedMs };
  } catch (error) {
    const code =
      error instanceof FaceMaskFatalError
        ? error.code
        : error instanceof RemoveFaceImageError
          ? error.code
          : "INTERNAL_ERROR";
    const index = error instanceof FaceMaskFatalError ? error.index : undefined;
    console.error(
      `[faceMask] fatal code=${code}` +
        (index !== undefined ? ` index=${index}` : ""),
      error,
    );
    deps.emit(
      index !== undefined
        ? `FACEMASK ERROR ${index} ${code}`
        : `FACEMASK ERROR ${code}`,
      true,
    );
    return null;
  } finally {
    setFaceMaskRunning(false);
  }
};
