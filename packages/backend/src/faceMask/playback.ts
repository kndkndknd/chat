import { streamsRedis, streamList } from "../data";
import { stopStream as stopTargetStream } from "../cmd/splitSpace/stopStream";
import { isUploading } from "../stream/uploadModule/uploadState";
import { RemoveFaceImageError } from "../removeFaceImage/errors";
import { stringEmit } from "../socket/ioEmit";
import {
  faceMaskProvider,
  type FaceMaskProviderInput,
  type FaceMaskProviderResult,
} from "./provider";
import { FaceMaskSidecarError } from "./sidecarClient";
import { registerMaskedStream } from "./maskedStream";
import { isFaceMaskRunning, setFaceMaskRunning } from "./state";
import { isMaskedStreamName } from "./streamName";
import type { FaceMaskTargetStream } from "./types";

export const JPEG_DATA_URL_PREFIX = "data:image/jpeg;base64,";

type PlaybackEntry = {
  video?: unknown;
  faceMasked?: unknown;
  faceMaskStatus?: unknown;
  [key: string]: unknown;
};

export type FaceMaskPlaybackDeps = {
  ensureReady: () => Promise<void>;
  isStreamUploading: (name: string) => boolean;
  isStreamAvailable: (name: string) => Promise<boolean>;
  stopStream: (name: FaceMaskTargetStream) => void;
  getLength: (name: string) => Promise<number>;
  getRaw: (name: string, index: number) => Promise<string | null>;
  setMaskedVideo: (
    name: string,
    index: number,
    video: string | null,
    status: "masked" | "no_face",
  ) => Promise<void>;
  registerMaskedStream: (stream: string) => Promise<void>;
  mask: (input: FaceMaskProviderInput) => Promise<FaceMaskProviderResult>;
  emit: (text: string, timeout?: boolean, target?: string) => void;
  now: () => number;
};

export type FaceMaskPlaybackResult = {
  stream: FaceMaskTargetStream;
  total: number;
  masked: number;
  noFace: number;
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
  "SIDECAR_UNAVAILABLE",
  "SIDECAR_REQUEST_REJECTED",
  "UNAUTHORIZED",
]);

const defaultDeps: FaceMaskPlaybackDeps = {
  ensureReady: () => faceMaskProvider.ensureReady(),
  isStreamUploading: (name) => isUploading(name),
  isStreamAvailable: async (name) => {
    // PLAYBACK / TIMELAPSE は空でも実行可能。UPLOAD / RECORD AS で
    // 追加された動的ストリームだけ、streamList と Redis の両方を確認する。
    if (name === "PLAYBACK" || name === "TIMELAPSE") return true;
    if (!streamList.includes(name)) return false;
    return streamsRedis.hasKey(name);
  },
  stopStream: (name) => stopTargetStream(name),
  getLength: (name) => streamsRedis.getLength(name),
  getRaw: (name, index) => streamsRedis.getRaw(name, index),
  setMaskedVideo: (name, index, video, status) =>
    streamsRedis.setMaskedVideo(name, index, video, status),
  registerMaskedStream: (stream) => registerMaskedStream(stream),
  mask: (input) => faceMaskProvider.mask(input),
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

const isFatalServiceError = (error: unknown): boolean =>
  (error instanceof RemoveFaceImageError ||
    error instanceof FaceMaskSidecarError) &&
  FATAL_SERVICE_CODES.has(error.code);

const isJpegDataUrl = (value: unknown): value is string =>
  typeof value === "string" &&
  value.startsWith(JPEG_DATA_URL_PREFIX) &&
  value.length > JPEG_DATA_URL_PREFIX.length;

const readTotal = async (
  deps: FaceMaskPlaybackDeps,
  stream: FaceMaskTargetStream,
): Promise<number> => {
  try {
    return await deps.getLength(stream);
  } catch {
    throw new FaceMaskFatalError("REDIS_ERROR");
  }
};

const readEntry = async (
  deps: FaceMaskPlaybackDeps,
  stream: FaceMaskTargetStream,
  index: number,
): Promise<string> => {
  let raw: string | null;
  try {
    raw = await deps.getRaw(stream, index);
  } catch {
    throw new FaceMaskFatalError("REDIS_ERROR", index);
  }
  if (raw === null) {
    throw new FaceMaskFatalError("ENTRY_NOT_FOUND", index);
  }
  return raw;
};

/**
 * 対象ストリーム（PLAYBACK / TIMELAPSE）の全エントリを順にマスクし、
 * video を上書きせず maskedVideo / faceMaskStatus へ保存する。
 * 実行時に対象ストリームの <stream>_MASKED を再生用ストリームとして登録する。
 *
 * - 実行開始時の LLEN をスナップショットする
 * - faceMaskStatus が処理済み（または旧 faceMasked: true）のエントリはスキップする
 * - video が空ならスキップする
 * - 1枚単位のマスク失敗はスキップし、最後に FACEMASK DONE を送る
 * - 非JPEG、Redisエラー、JSON破損は停止して FACEMASK ERROR を送る
 */
export const startFaceMaskStream = async (
  stream: FaceMaskTargetStream,
  source?: string,
  overrides: Partial<FaceMaskPlaybackDeps> = {},
): Promise<FaceMaskPlaybackResult | null> => {
  const deps: FaceMaskPlaybackDeps = { ...defaultDeps, ...overrides };

  if (isFaceMaskRunning()) {
    deps.emit("FACEMASK BUSY", true, source);
    return null;
  }

  // 検証中に別のFACEMASKが入らないよう、awaitより先に実行中フラグを立てる。
  setFaceMaskRunning(true, stream);
  let started = 0;
  let total = 0;
  let masked = 0;
  let noFace = 0;
  let skippedEmpty = 0;
  let skippedMasked = 0;
  let failed = 0;

  try {
    started = deps.now();
    if (isMaskedStreamName(stream)) {
      deps.emit("FACEMASK ERROR INVALID_STREAM", true);
      return null;
    }
    if (deps.isStreamUploading(stream)) {
      deps.emit("FACEMASK ERROR UPLOAD_IN_PROGRESS", true);
      return null;
    }

    let available = false;
    try {
      available = await deps.isStreamAvailable(stream);
    } catch {
      throw new FaceMaskFatalError("REDIS_ERROR");
    }
    if (!available) {
      deps.emit("FACEMASK ERROR INVALID_STREAM", true);
      return null;
    }

    // プロバイダが使えない場合は再生を止める前に失敗させる。
    await deps.ensureReady();
    try {
      await deps.registerMaskedStream(stream);
    } catch {
      throw new FaceMaskFatalError("REDIS_ERROR");
    }
    deps.stopStream(stream);
    total = await readTotal(deps, stream);

    for (let i = 0; i < total; i++) {
      const raw = await readEntry(deps, stream, i);

      let entry: PlaybackEntry;
      try {
        entry = JSON.parse(raw) as PlaybackEntry;
      } catch {
        throw new FaceMaskFatalError("INVALID_JSON", i);
      }
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
        throw new FaceMaskFatalError("INVALID_ENTRY", i);
      }

      if (
        entry.faceMaskStatus === "masked" ||
        entry.faceMaskStatus === "no_face" ||
        entry.faceMasked === true
      ) {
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
      let result: FaceMaskProviderResult;
      try {
        result = await deps.mask({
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

      // 顔を検出したのにマスク画像がない状態は、顔が残ったまま
      // 処理済みにしない。マーカーを付けず次回再試行する。
      if (
        result.facesDetected > 0 &&
        (!result.masked || !result.imageBase64)
      ) {
        failed += 1;
        console.error(
          `[faceMask] index=${i} face detected but no mask; skipped`,
        );
        continue;
      }

      try {
        if (result.masked && result.imageBase64) {
          await deps.setMaskedVideo(
            stream,
            i,
            `${JPEG_DATA_URL_PREFIX}${result.imageBase64}`,
            "masked",
          );
          masked += 1;
        } else {
          // 顔0件。画像は変更せず、再実行時のスキップ用に no_face を記録する。
          await deps.setMaskedVideo(stream, i, null, "no_face");
          noFace += 1;
        }
      } catch {
        throw new FaceMaskFatalError("REDIS_ERROR", i);
      }
    }

    deps.emit("FACEMASK DONE", true);
    const elapsedMs = deps.now() - started;
    console.log(
      `[faceMask] done stream=${stream} total=${total} masked=${masked} ` +
        `noFace=${noFace} skippedEmpty=${skippedEmpty} ` +
        `skippedMasked=${skippedMasked} failed=${failed} ` +
        `elapsedMs=${elapsedMs}`,
    );
    return {
      stream,
      total,
      masked,
      noFace,
      skippedEmpty,
      skippedMasked,
      failed,
      elapsedMs,
    };
  } catch (error) {
    const code =
      error instanceof FaceMaskFatalError ||
      error instanceof RemoveFaceImageError ||
      error instanceof FaceMaskSidecarError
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

// 既存の呼び出し・テスト用の PLAYBACK ラッパー。
export const startFaceMaskPlayback = (
  source?: string,
  overrides: Partial<FaceMaskPlaybackDeps> = {},
): Promise<FaceMaskPlaybackResult | null> =>
  startFaceMaskStream("PLAYBACK", source, overrides);
