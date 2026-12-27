import crypto from "crypto";
import { clientState } from "../state";
import {
  videoChatMirrorEmit,
  videoChatRequestEmit,
  videoChatStopEmit,
} from "../socket/ioEmit";
import {
  clearVideoChatQueue,
  pushVideoChatClip,
  shiftVideoChatClip,
  unshiftVideoChatClip,
} from "../redis/videoChatRedis";
import { tileMeta } from "../clientSetting/tileLayout";
import {
  filterClientIdsBySide,
  routingSideForSampleRate,
  type ProjectSide,
} from "../project/projectMode";
import { resolveEffectiveSampleRate } from "../stream/effectiveSampleRate";
import { normalizeVideoChatSampleRate } from "./videoChatSampleRate";
import type { VideoChatClip } from "../redis/videoChatRedis";
import type {
  VideoChatMaxLengthMs,
  VideoChatMinLengthMs,
  VideoChatUploadDataType,
} from "../../../../types";

// VIDEOCHAT の再生速度・ピッチに使うサンプルレート。
// SAMPLERATE コマンドの VIDEOCHAT キーを参照し、RANDOM RATE が有効な場合は
// クリップ再生ごとに選ばれた実効値（未設定・不正値は 44100Hz）を使う。
export const VIDEO_CHAT_DEFAULT_SAMPLE_RATE = 44100;
export const getVideoChatPlaybackSampleRate = (): number =>
  normalizeVideoChatSampleRate(resolveEffectiveSampleRate("VIDEOCHAT")) ??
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

// 対象は videoChatTarget:true の端末。接続時の既定値は stream と同じ。
// projection 等も含み、送信元自身も除外しない。
export const getVideoChatTargets = (): string[] =>
  Object.keys(clientState.client).filter(
    (id) => clientState.client[id]?.videoChatTarget === true,
  );

const getVideoChatTargetsBySide = (side?: ProjectSide): string[] => {
  const targets = getVideoChatTargets();
  if (side === undefined) return targets;
  return filterClientIdsBySide(targets, side, clientState.client);
};

const pickRandomTarget = (targets: string[]): string | undefined => {
  if (targets.length === 0) return undefined;
  const index = Math.min(
    targets.length - 1,
    Math.floor(Math.random() * targets.length),
  );
  return targets[index];
};

export const pickVideoChatTarget = (
  side?: ProjectSide,
): string | undefined => pickRandomTarget(getVideoChatTargetsBySide(side));

// VIDEOCHAT TRUE / VIDEOCHAT FALSE の引数を解釈する。
export const parseVideoChatTargetFlag = (value?: string): boolean | undefined => {
  const normalized = value?.trim().toUpperCase();
  if (normalized === "TRUE") return true;
  if (normalized === "FALSE") return false;
  return undefined;
};

// 指定端末を VIDEOCHAT の中継対象に追加 / 除外する。
export const setVideoChatTarget = (
  clientId: string,
  enabled: boolean,
): boolean => {
  const client = clientState.client[clientId];
  if (!client) return false;
  client.videoChatTarget = enabled;
  return true;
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

// 0.3 倍速未満のときの非 project 全画面ミラー先。送信元を優先的に除外する。
const pickNonProjectMirrorTarget = (excludeId?: string): string | undefined => {
  const candidates = getVideoChatTargetsBySide("normal");
  if (candidates.length === 0) return undefined;
  const excluding =
    excludeId !== undefined
      ? candidates.filter((id) => id !== excludeId)
      : candidates;
  return pickRandomTarget(excluding.length > 0 ? excluding : candidates);
};

/**
 * クリップを再生するリクエスト（録画も行う主宛先）と、PROJECT モード時の
 * 映像のみ再生 mirror を送る。0.3 倍速（13230Hz）以上は非 project 側、
 * 未満は project 側が音声の宛先になる。PROJECT モード OFF では従来どおり。
 */
const relayVideoChatClip = async (
  sessionId: string,
  clip: VideoChatClip,
): Promise<void> => {
  if (activeSessionId !== sessionId) return;

  const sampleRate = getVideoChatPlaybackSampleRate();
  const side = routingSideForSampleRate(sampleRate);

  if (side === undefined) {
    const target = pickVideoChatTarget();
    if (target === undefined) {
      await unshiftVideoChatClip(clip);
      console.warn("[videoChat] no stream client available; restored clip");
      return;
    }
    videoChatRequestEmit(target, {
      sessionId,
      length: randomVideoChatLength(),
      clip,
      sampleRate,
    });
    return;
  }

  const target = pickVideoChatTarget(side);
  if (target === undefined) {
    // PROJECT モード中は許容側に候補がいなければ再生せず、反対側へもフォールバックしない。
    await unshiftVideoChatClip(clip);
    console.warn(
      `[videoChat] no ${side} client available; restored clip`,
    );
    return;
  }

  const tile = tileMeta("VIDEOCHAT");

  if (side === "normal") {
    // 0.3倍速以上: 非 project 端末で音声＋映像、project 端末は映像のみ TILE。
    videoChatRequestEmit(target, {
      sessionId,
      length: randomVideoChatLength(),
      clip,
      sampleRate,
    });
    for (const id of getVideoChatTargetsBySide("project")) {
      videoChatMirrorEmit(id, { sessionId, clip, sampleRate, ...tile });
    }
    return;
  }

  // 0.3倍速未満: project 端末で音声＋映像 TILE、他の project 端末は映像のみ TILE、
  // ランダムな非 project 端末は映像のみ全画面。
  videoChatRequestEmit(target, {
    sessionId,
    length: randomVideoChatLength(),
    clip,
    sampleRate,
    ...tile,
  });
  for (const id of getVideoChatTargetsBySide("project")) {
    if (id === target) continue;
    videoChatMirrorEmit(id, { sessionId, clip, sampleRate, ...tile });
  }
  const mirrorTarget = pickNonProjectMirrorTarget(clip.from);
  if (mirrorTarget !== undefined) {
    videoChatMirrorEmit(mirrorTarget, { sessionId, clip, sampleRate });
  }
};

/**
 * 実行中セッションで対象端末がいなくなり先頭へ戻されたクリップが残っていれば、
 * 対象端末が復帰したタイミングで中継を再開する。
 */
export const resumeVideoChatIfPending = (): Promise<void> => {
  const sessionId = activeSessionId;
  if (sessionId === null) return Promise.resolve();

  return enqueueTask(async () => {
    if (activeSessionId !== sessionId) return;

    const head = await shiftVideoChatClip();
    if (!head) return;
    if (activeSessionId !== sessionId) return;

    await relayVideoChatClip(sessionId, head);
  });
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

    await relayVideoChatClip(data.sessionId, head);
  });
};
