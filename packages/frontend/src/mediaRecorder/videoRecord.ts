import { socketState, streamState } from "../state";
import { recordAll, type Recording } from "./recorder";
import type {
  VideoRecordDoneDataType,
  VideoRecordUploadDataType,
} from "../../../../types";

export type VideoRecordRequestFromServer = {
  sessionId: string;
  totalChunks: number;
  minMs: number;
  maxMs: number;
};

export const VIDEO_RECORD_MIN_LENGTH_MS = 100;
export const VIDEO_RECORD_MAX_LENGTH_MS = 1500;
export const VIDEO_RECORD_CHUNKS_PER_CLIENT = 10;
const RECORD_RETRY_ATTEMPTS = 3;

let processing = false;
let currentSessionId: string | null = null;
let currentAbortController: AbortController | null = null;
let processingToken = 0;
const stoppedSessionIds = new Set<string>();

const isAbortError = (err: unknown): boolean =>
  err instanceof Error && err.name === "AbortError";

export const pickVideoRecordDurationMs = (
  minMs: number,
  maxMs: number,
): number => {
  const min = Math.max(VIDEO_RECORD_MIN_LENGTH_MS, Math.round(minMs));
  const max = Math.min(
    VIDEO_RECORD_MAX_LENGTH_MS,
    Math.max(min, Math.round(maxMs)),
  );
  return min + Math.floor(Math.random() * (max - min + 1));
};

/**
 * STOP / STOP VIDEORECORD で、録画中の MediaRecorder と送信ループを中断する。
 */
export function stopVideoRecord(): void {
  if (currentSessionId !== null) {
    stoppedSessionIds.add(currentSessionId);
  }
  processingToken++;
  processing = false;
  currentAbortController?.abort();
  currentAbortController = null;
  currentSessionId = null;
}

const emitDone = (
  sessionId: string,
  reason: VideoRecordDoneDataType["reason"],
): void => {
  const socket = socketState.socket;
  if (!socket || !socket.isOpen) return;
  const payload: VideoRecordDoneDataType = { sessionId, reason };
  socket.emit("videoRecordDoneFromClient", payload);
};

/**
 * サーバから録画開始要求を受けたクライアントは、0.1〜1.5 秒の独立した
 * 録画を totalChunks 本だけ順に作成し、都度 WebSocket へ送信する。
 */
export async function handleVideoRecordRequest(
  data: VideoRecordRequestFromServer,
): Promise<void> {
  if (
    !data ||
    typeof data.sessionId !== "string" ||
    data.sessionId.length === 0 ||
    !Number.isFinite(data.totalChunks) ||
    data.totalChunks < 1 ||
    !Number.isFinite(data.minMs) ||
    !Number.isFinite(data.maxMs)
  ) {
    return;
  }
  if (stoppedSessionIds.has(data.sessionId)) return;
  if (processing) {
    console.warn("[videoRecord] already processing; ignored request");
    return;
  }

  const stream = streamState.stream;
  if (stream === null || stream === undefined) {
    console.warn("[videoRecord] streamState.stream is not ready");
    emitDone(data.sessionId, "error");
    return;
  }

  processing = true;
  const sessionId = data.sessionId;
  currentSessionId = sessionId;
  const token = ++processingToken;
  const totalChunks = Math.min(
    VIDEO_RECORD_CHUNKS_PER_CLIENT,
    Math.floor(data.totalChunks),
  );

  try {
    for (let seq = 0; seq < totalChunks; seq++) {
      if (token !== processingToken) return;

      const socket = socketState.socket;
      if (!socket || !socket.isOpen) {
        console.warn("[videoRecord] socket is not open; recording stopped");
        return;
      }

      let sent = false;
      for (
        let attempt = 0;
        attempt < RECORD_RETRY_ATTEMPTS && !sent;
        attempt++
      ) {
        if (token !== processingToken) return;

        const durationMs = pickVideoRecordDurationMs(data.minMs, data.maxMs);
        const controller = new AbortController();
        currentAbortController = controller;
        let recordings: Recording[];
        try {
          recordings = await recordAll(stream, durationMs, {
            signal: controller.signal,
          });
        } catch (err) {
          if (isAbortError(err) || controller.signal.aborted) return;
          console.error("[videoRecord] recording failed:", err);
          emitDone(sessionId, "error");
          return;
        } finally {
          if (currentAbortController === controller) {
            currentAbortController = null;
          }
        }

        if (token !== processingToken) return;

        const candidate = recordings[0];
        if (!candidate || candidate.blob.size === 0) continue;

        let buffer: ArrayBuffer;
        try {
          buffer = await candidate.blob.arrayBuffer();
        } catch (err) {
          console.error("[videoRecord] failed to read recording blob:", err);
          emitDone(sessionId, "error");
          return;
        }
        if (token !== processingToken) return;

        const payload: VideoRecordUploadDataType = {
          sessionId,
          seq,
          durationMs,
          container: candidate.container,
          mimeType: candidate.mimeType,
          blob: buffer,
        };
        socket.emit("videoRecordFromClient", payload);
        sent = true;
      }

      if (!sent) {
        console.warn("[videoRecord] failed to record a non-empty chunk");
        emitDone(sessionId, "error");
        return;
      }
    }

    if (token === processingToken) {
      emitDone(sessionId, "completed");
    }
  } finally {
    if (token === processingToken) {
      processing = false;
      currentSessionId = null;
      currentAbortController = null;
    }
  }
}
