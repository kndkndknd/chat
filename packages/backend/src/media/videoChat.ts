import crypto from "crypto";
import { clientState, sampleRateState } from "../state";
import { videoChatRequestEmit, videoChatStopEmit } from "../socket/ioEmit";
import {
  clearVideoChatQueue,
  pushVideoChatClip,
  shiftVideoChatClip,
  unshiftVideoChatClip,
} from "../redis/videoChatRedis";
import { normalizeVideoChatSampleRate } from "./videoChatSampleRate";
import type { VideoChatClip } from "../redis/videoChatRedis";
import type {
  VideoChatMaxLengthMs,
  VideoChatMinLengthMs,
  VideoChatUploadDataType,
} from "../../../../types";

// VIDEOCHAT の再生速度・ピッチに使うサンプルレート。
// SAMPLERATE コマンドの VIDEOCHAT キー（未設定・不正値は 44100Hz）を参照する。
export const VIDEO_CHAT_DEFAULT_SAMPLE_RATE = 44100;
export const getVideoChatPlaybackSampleRate = (): number =>
  normalizeVideoChatSampleRate(sampleRateState.sampleRate.VIDEOCHAT) ??
  VIDEO_CHAT_DEFAULT_SAMPLE_RATE;

// 空・再生不能なクリップを避けるための最小録画長 (ms)。最大は 1000ms。
export const VIDEO_CHAT_MIN_LENGTH_MS: VideoChatMinLengthMs = 300;
export const VIDEO_CHAT_MAX_LENGTH_MS: VideoChatMaxLengthMs = 1000;

let activeSessionId: string | null = null;

// push/shift や対象不在時の先頭へ戻す処理が並行アップロードで混ざらないよう、
// VIDEOCHAT 関連の Redis 操作はこのプロミスチェーンで直列化する。
let queueChain: Promise<void> = Promise.resolve();

const enqueueTask = (task: () => Promise<void>): Promise<void> => {
  const run = queueChain.then(task);
  queueChain = run.catch((err) => {
    console.error("[videoChat] queued task failed:", err);
  });
  return run;
};

export const randomVideoChatLength = (): number => {
  const span = VIDEO_CHAT_MAX_LENGTH_MS - VIDEO_CHAT_MIN_LENGTH_MS + 1;
  return VIDEO_CHAT_MIN_LENGTH_MS + Math.floor(Math.random() * span);
};

// 対象は stream:true のカメラ端末。projection 等も含み、送信元自身も除外しない。
export const getVideoChatTargets = (): string[] =>
  Object.keys(clientState.client).filter(
    (id) => clientState.client[id]?.stream === true,
  );

export const pickVideoChatTarget = (): string | undefined => {
  const targets = getVideoChatTargets();
  if (targets.length === 0) return undefined;
  const index = Math.min(
    targets.length - 1,
    Math.floor(Math.random() * targets.length),
  );
  return targets[index];
};

export const startVideoChat = async (): Promise<boolean> => {
  if (activeSessionId !== null) return false;
  if (getVideoChatTargets().length === 0) {
    console.warn("[videoChat] no stream client available");
    return false;
  }

  const sessionId = crypto.randomUUID();
  activeSessionId = sessionId;

  try {
    await enqueueTask(async () => {
      await clearVideoChatQueue();
    });
  } catch (err) {
    console.error("[videoChat] failed to clear queue on start:", err);
  }

  if (activeSessionId !== sessionId) return false;

  const target = pickVideoChatTarget();
  if (target === undefined) {
    activeSessionId = null;
    return false;
  }

  videoChatRequestEmit(target, {
    sessionId,
    length: randomVideoChatLength(),
  });
  return true;
};

/**
 * VIDEOCHAT を停止する。セッションを同期的に無効化してから、直列キュー経由で
 * Redis キューのクリアを予約する (進行中のアップロード処理の後ろに並ぶ)。
 */
export const stopVideoChat = (): void => {
  const wasActive = activeSessionId !== null;
  activeSessionId = null;
  if (wasActive) {
    videoChatStopEmit();
  }
  void enqueueTask(async () => {
    await clearVideoChatQueue();
  }).catch((err) => {
    console.error("[videoChat] failed to clear queue on stop:", err);
  });
};

// VIDEOCHAT 再入力時は停止として扱う。実行中でなければ開始する。
export const toggleVideoChat = async (): Promise<void> => {
  if (activeSessionId !== null) {
    stopVideoChat();
    return;
  }
  await startVideoChat();
};

export const handleVideoChatUpload = (
  data: VideoChatUploadDataType,
  from: string,
): Promise<void> => {
  if (activeSessionId === null || data.sessionId !== activeSessionId) {
    console.warn("[videoChat] dropped upload for inactive/stale session");
    return Promise.resolve();
  }

  return enqueueTask(async () => {
    if (activeSessionId !== data.sessionId) return;

    const clip: VideoChatClip = {
      container: data.container,
      mimeType: data.mimeType,
      blob: data.blob,
      from,
      createdAt: Date.now(),
    };

    await pushVideoChatClip(clip);

    if (activeSessionId !== data.sessionId) return;

    const head = await shiftVideoChatClip();
    if (!head) return;

    if (activeSessionId !== data.sessionId) return;

    const target = pickVideoChatTarget();
    if (target === undefined) {
      // 対象端末がいない場合は取り出した clip をキューの先頭へ戻す。
      await unshiftVideoChatClip(head);
      console.warn("[videoChat] no stream client available; restored clip");
      return;
    }

    videoChatRequestEmit(target, {
      sessionId: data.sessionId,
      length: randomVideoChatLength(),
      clip: head,
      sampleRate: getVideoChatPlaybackSampleRate(),
    });
  });
};
