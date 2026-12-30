import { socketState, streamState } from "../state";
import { isPlayableRecording } from "./playable";
import {
  playRecording,
  type PlaybackHandle,
  type PlaybackTile,
} from "./playRecording";
import { recordAll, type Recording } from "./recorder";
import type {
  VideoChatClipType,
  VideoChatMaxLengthMs,
  VideoChatMinLengthMs,
} from "../../../../types";

export type VideoChatClip = VideoChatClipType;

export type VideoChatTilePayload = {
  tile?: boolean;
  key?: string;
  position?: PlaybackTile["position"];
};

export type VideoChatRequestFromServer = {
  sessionId: string;
  length: number;
  // VIDEOCHAT の設定済み最大録画長 (ms)。未指定時は従来の 1000ms を上限にする。
  maxLength?: number;
  clip?: VideoChatClip;
  // clip 再生時の再生サンプルレート (Hz)。SAMPLERATE コマンドの VIDEOCHAT 値。
  sampleRate?: number;
  // false の場合はクリップ再生のみ行い、録画・アップロードをしない。
  record?: boolean;
} & VideoChatTilePayload;

// PROJECT モード時に録画なしで映像のみ再生させる mirror。
export type VideoChatMirrorFromServer = {
  sessionId: string;
  clip: VideoChatClip;
  sampleRate?: number;
} & VideoChatTilePayload;

// バックエンドの VIDEO_CHAT_MIN_LENGTH_MS と同じ最低値。
// 空 Blob 等で失敗した場合はこの値を段階的に上げて再試行する。
export const VIDEO_CHAT_MIN_LENGTH_MS: VideoChatMinLengthMs = 300;
// maxLength が未指定（旧バックエンド）のときのフォールバック上限。
export const VIDEO_CHAT_MAX_LENGTH_MS: VideoChatMaxLengthMs = 1000;
export const VIDEO_CHAT_RETRY_STEP_MS = 100;

let learnedMinLengthMs: number = VIDEO_CHAT_MIN_LENGTH_MS;
let processing = false;
let processingToken = 0;
let currentAbortController: AbortController | null = null;
let currentPlayback: PlaybackHandle | null = null;
let currentMirrorPlayback: PlaybackHandle | null = null;
let lastSessionId: string | null = null;
const stoppedSessionIds = new Set<string>();

const isAbortError = (err: unknown): boolean =>
  err instanceof Error && err.name === "AbortError";

const stopPlaybackHandle = (
  handle: PlaybackHandle | null,
  label: string,
): null => {
  if (handle === null) return null;
  try {
    handle.stop();
  } catch (err) {
    console.error(`[videoChat] failed to stop ${label} playback:`, err);
  }
  return null;
};

const stopCurrentPlayback = (): void => {
  currentPlayback = stopPlaybackHandle(currentPlayback, "main");
};

const stopCurrentMirrorPlayback = (): void => {
  currentMirrorPlayback = stopPlaybackHandle(currentMirrorPlayback, "mirror");
};

const playbackTile = (
  data: VideoChatTilePayload,
): PlaybackTile | undefined =>
  data.tile && data.key && data.position
    ? { key: data.key, position: data.position }
    : undefined;

const cancelCurrentWork = (): void => {
  processingToken++;
  processing = false;
  currentAbortController?.abort();
  currentAbortController = null;
  stopCurrentPlayback();
  stopCurrentMirrorPlayback();
};

/**
 * STOP / VIDEOCHAT 再入力 (停止) で、録画・再生・保留中の処理を中断する。
 */
export function stopVideoChat(): void {
  if (lastSessionId !== null) {
    stoppedSessionIds.add(lastSessionId);
  }
  cancelCurrentWork();
}

export async function handleVideoChatRequest(
  data: VideoChatRequestFromServer,
): Promise<void> {
  if (
    !data ||
    typeof data.sessionId !== "string" ||
    data.sessionId.length === 0 ||
    !Number.isFinite(data.length)
  ) {
    return;
  }
  if (stoppedSessionIds.has(data.sessionId)) return;

  if (lastSessionId !== data.sessionId) {
    if (lastSessionId !== null) stoppedSessionIds.add(lastSessionId);
    cancelCurrentWork();
    lastSessionId = data.sessionId;
  }

  if (processing) {
    console.warn("[videoChat] already processing; ignored request");
    return;
  }

  processing = true;
  const token = ++processingToken;

  try {
    stopCurrentMirrorPlayback();

    if (data.clip) {
      stopCurrentPlayback();
      try {
        const tile = playbackTile(data);
        currentPlayback = playRecording({
          container: data.clip.container,
          mimeType: data.clip.mimeType,
          blob: data.clip.blob,
          sampleRate: data.sampleRate,
          ...(tile ? { tile } : {}),
        });
      } catch (err) {
        console.error("[videoChat] playback failed:", err);
      }
    }

    // OUT のみの端末は再生だけ行い、次クリップの録画はサーバが IN 端末へ依頼する。
    if (data.record === false) {
      return;
    }

    const stream = streamState.stream;
    if (stream === null || stream === undefined) {
      console.warn("[videoChat] streamState.stream is not ready");
      return;
    }

    const maxLength = Math.max(
      VIDEO_CHAT_MIN_LENGTH_MS,
      Number.isFinite(data.maxLength)
        ? Math.floor(data.maxLength as number)
        : VIDEO_CHAT_MAX_LENGTH_MS,
    );
    learnedMinLengthMs = Math.min(learnedMinLengthMs, maxLength);
    let length = Math.min(
      maxLength,
      Math.max(
        learnedMinLengthMs,
        Number.isFinite(data.length) ? Math.floor(data.length) : learnedMinLengthMs,
      ),
    );
    let usable: Recording | null = null;

    while (true) {
      if (token !== processingToken) return;

      const controller = new AbortController();
      currentAbortController = controller;
      let recordings: Recording[];
      try {
        recordings = await recordAll(stream, length, {
          signal: controller.signal,
        });
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        console.error("[videoChat] recording failed:", err);
        return;
      } finally {
        if (currentAbortController === controller) {
          currentAbortController = null;
        }
      }

      if (token !== processingToken) return;

      const candidate = recordings[0];
      if (candidate && (await isPlayableRecording(candidate))) {
        usable = candidate;
        break;
      }

      if (token !== processingToken) return;

      // 空 Blob や再生不能なクリップだった場合は最小長を上げて再試行する。
      if (length >= maxLength) {
        console.warn("[videoChat] failed to record a playable clip at max length");
        return;
      }
      learnedMinLengthMs = Math.min(
        maxLength,
        Math.max(learnedMinLengthMs, length) + VIDEO_CHAT_RETRY_STEP_MS,
      );
      length = Math.min(maxLength, learnedMinLengthMs);
    }

    if (token !== processingToken) return;

    const socket = socketState.socket;
    if (!socket || !socket.isOpen) {
      console.warn("[videoChat] socket is not open; recording was not sent");
      return;
    }

    let buffer: ArrayBuffer;
    try {
      buffer = await usable.blob.arrayBuffer();
    } catch (err) {
      console.error("[videoChat] failed to read recording blob:", err);
      return;
    }
    if (token !== processingToken) return;

    socket.emit("videoChatFromClient", {
      sessionId: data.sessionId,
      container: usable.container,
      mimeType: usable.mimeType,
      blob: buffer,
    });
  } finally {
    if (token === processingToken) {
      processing = false;
    }
  }
}

/**
 * PROJECT モード時の映像のみ再生（音声なし）を処理する。
 * tile 指定があれば TILE、なければ全画面で描画し、録画・アップロードは行わない。
 */
export function handleVideoChatMirror(data: VideoChatMirrorFromServer): void {
  if (
    !data ||
    typeof data.sessionId !== "string" ||
    data.sessionId.length === 0 ||
    !data.clip
  ) {
    return;
  }
  if (stoppedSessionIds.has(data.sessionId)) return;

  if (lastSessionId !== data.sessionId) {
    if (lastSessionId !== null) stoppedSessionIds.add(lastSessionId);
    cancelCurrentWork();
    lastSessionId = data.sessionId;
  }

  stopCurrentPlayback();
  stopCurrentMirrorPlayback();

  try {
    const tile = playbackTile(data);
    currentMirrorPlayback = playRecording({
      container: data.clip.container,
      mimeType: data.clip.mimeType,
      blob: data.clip.blob,
      sampleRate: data.sampleRate,
      audio: false,
      ...(tile ? { tile } : {}),
    });
  } catch (err) {
    console.error("[videoChat] mirror playback failed:", err);
  }
}
