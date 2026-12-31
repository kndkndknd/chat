import { socketState } from "../state";
import {
  playRecording,
  type PlaybackEndReason,
  type PlaybackHandle,
  type PlaybackTile,
} from "./playRecording";
import type {
  VideoPlaybackDataType,
  VideoPlaybackEndDataType,
} from "../../../../types";

export type VideoPlaybackFromServer = VideoPlaybackDataType;
export type VideoPlaybackMirrorFromServer = VideoPlaybackDataType;

type ActiveMain = {
  playbackId: string;
  chunkId: string;
  handle: PlaybackHandle | null;
  ended: boolean;
};

let currentPlaybackId: string | null = null;
let activeMain: ActiveMain | null = null;
let currentMirrorHandle: PlaybackHandle | null = null;
const stoppedPlaybackIds = new Set<string>();

const stopHandle = (handle: PlaybackHandle | null, label: string): null => {
  if (handle === null) return null;
  try {
    handle.stop();
  } catch (err) {
    console.error(`[videoPlayback] failed to stop ${label} playback:`, err);
  }
  return null;
};

const stopCurrentHandles = (): void => {
  const mainHandle = activeMain?.handle ?? null;
  activeMain = null;
  stopHandle(mainHandle, "main");
  stopHandle(currentMirrorHandle, "mirror");
  currentMirrorHandle = null;
};

const beginMessage = (playbackId: string): boolean => {
  if (stoppedPlaybackIds.has(playbackId)) return false;
  if (currentPlaybackId !== playbackId) {
    if (currentPlaybackId !== null) {
      stoppedPlaybackIds.add(currentPlaybackId);
    }
    stopCurrentHandles();
    currentPlaybackId = playbackId;
  }
  return true;
};

const isPlaybackDataValid = (data: VideoPlaybackDataType): boolean =>
  data !== undefined &&
  data !== null &&
  typeof data.playbackId === "string" &&
  data.playbackId.length > 0 &&
  typeof data.chunkId === "string" &&
  data.chunkId.length > 0 &&
  data.clip !== undefined &&
  data.clip !== null &&
  typeof data.clip.container === "string" &&
  typeof data.clip.mimeType === "string" &&
  data.clip.blob instanceof ArrayBuffer;

const tileFromData = (data: VideoPlaybackDataType): PlaybackTile | undefined =>
  data.tile && data.key && data.position
    ? { key: data.key, position: data.position }
    : undefined;

const emitPlaybackEnd = (
  playbackId: string,
  chunkId: string,
  reason: PlaybackEndReason,
): void => {
  const socket = socketState.socket;
  if (!socket || !socket.isOpen) return;
  const payload: VideoPlaybackEndDataType = { playbackId, chunkId, reason };
  socket.emit("videoPlaybackEndFromClient", payload);
};

/**
 * サーバから送られたチャンクをメイン再生し、自然終了またはエラー時に
 * 一度だけ終了通知を返す。
 */
export function handleVideoPlayback(data: VideoPlaybackDataType): void {
  if (!isPlaybackDataValid(data)) return;
  if (!beginMessage(data.playbackId)) return;

  stopCurrentHandles();

  const entry: ActiveMain = {
    playbackId: data.playbackId,
    chunkId: data.chunkId,
    handle: null,
    ended: false,
  };
  activeMain = entry;

  const onEnded = (reason: PlaybackEndReason): void => {
    if (entry.ended) return;
    if (activeMain !== entry) return;
    entry.ended = true;
    activeMain = null;
    emitPlaybackEnd(entry.playbackId, entry.chunkId, reason);
  };

  let handle: PlaybackHandle | null = null;
  try {
    const tile = tileFromData(data);
    handle = playRecording({
      container: data.clip.container,
      mimeType: data.clip.mimeType,
      blob: data.clip.blob,
      sampleRate: data.sampleRate,
      ...(tile ? { tile } : {}),
      onEnded,
    });
  } catch (err) {
    console.error("[videoPlayback] playback failed:", err);
    handle = null;
  }

  if (handle === null) {
    onEnded("error");
    return;
  }
  entry.handle = handle;
  if (activeMain !== entry) {
    // playRecording が同期的に終了通知を返した場合などの後始末。
    stopHandle(handle, "main");
  }
}

/**
 * PROJECT モード時の映像のみミラー再生。終了通知は送らない。
 * 新しい再生要求を受けた端末は既存のメイン/ミラー再生を停止して差し替える。
 */
export function handleVideoPlaybackMirror(
  data: VideoPlaybackMirrorFromServer,
): void {
  if (!isPlaybackDataValid(data)) return;
  if (!beginMessage(data.playbackId)) return;

  stopCurrentHandles();

  try {
    const tile = tileFromData(data);
    const handle = playRecording({
      container: data.clip.container,
      mimeType: data.clip.mimeType,
      blob: data.clip.blob,
      sampleRate: data.sampleRate,
      audio: false,
      ...(tile ? { tile } : {}),
    });
    currentMirrorHandle = handle;
  } catch (err) {
    console.error("[videoPlayback] mirror playback failed:", err);
    currentMirrorHandle = null;
  }
}

/**
 * STOP / STOP VIDEOPLAYBACK で再生中のメイン・ミラーを停止する。
 */
export function stopVideoPlayback(playbackId?: string): void {
  if (typeof playbackId === "string" && playbackId.length > 0) {
    stoppedPlaybackIds.add(playbackId);
  } else if (currentPlaybackId !== null) {
    stoppedPlaybackIds.add(currentPlaybackId);
  }
  currentPlaybackId = null;
  stopCurrentHandles();
}
