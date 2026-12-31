import crypto from "crypto";
import { clientState, videoChatState } from "../state";
import {
  videoChatMirrorEmit,
  videoChatRequestEmit,
  videoChatStopEmit,
  videoChatTab5Emit,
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
import { TAB5_VIDEO_FPS, tab5ClipToWebm, webmToTab5Clip } from "./videoChatFfmpeg";
import type { VideoChatClip } from "../redis/videoChatRedis";
import type {
  VideoChatMaxLengthMs,
  VideoChatMinLengthMs,
  VideoChatTab5UploadDataType,
  VideoChatUploadDataType,
} from "../../../../types";

// VIDEOCHAT の再生速度・ピッチに使うサンプルレート。
// SAMPLERATE コマンドの VIDEOCHAT キーを参照し、RANDOM RATE が有効な場合は
// クリップ再生ごとに選ばれた実効値（未設定・不正値は 44100Hz）を使う。
export const VIDEO_CHAT_DEFAULT_SAMPLE_RATE = 44100;
export const getVideoChatPlaybackSampleRate = (): number =>
  normalizeVideoChatSampleRate(resolveEffectiveSampleRate("VIDEOCHAT")) ??
  VIDEO_CHAT_DEFAULT_SAMPLE_RATE;

// 空・再生不能なクリップを避けるための最小録画長 (ms)。範囲指定でもこれ未満は切り上げる。
export const VIDEO_CHAT_MIN_LENGTH_MS: VideoChatMinLengthMs = 300;
// VIDEOCHAT <min>-<max> 未指定時の最大録画長 (ms)。
export const VIDEO_CHAT_DEFAULT_MAX_LENGTH_MS: VideoChatMaxLengthMs = 1000;
// VIDEOCHAT <min>-<max> で指定できる最大録画長の上限 (ms)。
export const VIDEO_CHAT_MAX_LENGTH_LIMIT_MS = 10000;

export type VideoChatLengthRange = {
  minMs: number;
  maxMs: number;
};

export type VideoChatLengthRangeParseResult =
  | { ok: true; minMs: number; maxMs: number; reason?: undefined }
  | {
      ok: false;
      reason: "invalid" | "min>max";
      minMs?: undefined;
      maxMs?: undefined;
    };

const clampVideoChatLengthMs = (ms: number): number =>
  Math.min(
    VIDEO_CHAT_MAX_LENGTH_LIMIT_MS,
    Math.max(VIDEO_CHAT_MIN_LENGTH_MS, Math.round(ms)),
  );

/**
 * VIDEOCHAT <min>-<max> (秒、小数可) を ms の範囲へ変換する。
 * "-" を含まない引数は範囲指定ではないため undefined を返し、
 * 呼び出し側で TRUE/FALSE など既存の引数処理へフォールバックする。
 */
export const parseVideoChatLengthRange = (
  value?: string,
): VideoChatLengthRangeParseResult | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed.includes("-")) return undefined;
  const match = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (!match) return { ok: false, reason: "invalid" };

  const minSec = Number(match[1]);
  const maxSec = Number(match[2]);
  if (!Number.isFinite(minSec) || !Number.isFinite(maxSec)) {
    return { ok: false, reason: "invalid" };
  }
  if (minSec > maxSec) return { ok: false, reason: "min>max" };

  return {
    ok: true,
    minMs: clampVideoChatLengthMs(minSec * 1000),
    maxMs: clampVideoChatLengthMs(maxSec * 1000),
  };
};

const toStoredLengthMs = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value)
    ? clampVideoChatLengthMs(value)
    : fallback;

export const getVideoChatLengthRange = (): VideoChatLengthRange => {
  const stored = videoChatState.lengthRange;
  const minMs = toStoredLengthMs(stored?.minMs, VIDEO_CHAT_MIN_LENGTH_MS);
  const maxMs = Math.max(
    minMs,
    toStoredLengthMs(stored?.maxMs, VIDEO_CHAT_DEFAULT_MAX_LENGTH_MS),
  );
  return { minMs, maxMs };
};

export const setVideoChatLengthRange = (minMs: number, maxMs: number): void => {
  videoChatState.lengthRange.minMs = minMs;
  videoChatState.lengthRange.maxMs = maxMs;
};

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

const buildVideoChatLengthPayload = (): {
  length: number;
  maxLength: number;
} => {
  const { minMs, maxMs } = getVideoChatLengthRange();
  const span = maxMs - minMs + 1;
  return {
    length: minMs + Math.floor(Math.random() * span),
    maxLength: maxMs,
  };
};

export const randomVideoChatLength = (): number =>
  buildVideoChatLengthPayload().length;

// 対象は videoChatTarget:true の端末。接続時の既定値は stream と同じ。
// projection 等も含み、送信元自身も除外しない。
export const getVideoChatTargets = (): string[] =>
  Object.keys(clientState.client).filter(
    (id) => clientState.client[id]?.videoChatTarget === true,
  );

export type VideoChatRole = "in" | "out";

export const getVideoChatRoleIndices = (role: VideoChatRole): number[] => {
  const list =
    role === "in" ? videoChatState.inIndices : videoChatState.outIndices;
  return Array.isArray(list) ? list : [];
};

export const isVideoChatRoleConfigured = (role: VideoChatRole): boolean =>
  getVideoChatRoleIndices(role).length > 0;

export const isClientInVideoChatRole = (
  id: string,
  role: VideoChatRole,
): boolean => {
  const indices = getVideoChatRoleIndices(role);
  if (indices.length === 0) return true;
  const client = clientState.client[id];
  return client !== undefined && indices.includes(client.index);
};

export const setVideoChatRoleIndices = (
  role: VideoChatRole,
  indices: number[],
): void => {
  if (role === "in") {
    videoChatState.inIndices = indices;
  } else {
    videoChatState.outIndices = indices;
  }
};

export const clearVideoChatRoleIndices = (role?: VideoChatRole): void => {
  if (role === undefined || role === "in") videoChatState.inIndices = [];
  if (role === undefined || role === "out") videoChatState.outIndices = [];
};

const getVideoChatTargetsBySide = (side?: ProjectSide): string[] => {
  const targets = getVideoChatTargets();
  if (side === undefined) return targets;
  return filterClientIdsBySide(targets, side, clientState.client);
};

const getVideoChatRoleTargets = (
  role: VideoChatRole,
  side?: ProjectSide,
): string[] =>
  getVideoChatTargetsBySide(side).filter((id) =>
    isClientInVideoChatRole(id, role),
  );

export const getVideoChatInputTargets = (side?: ProjectSide): string[] =>
  getVideoChatRoleTargets("in", side);

export const getVideoChatOutputTargets = (side?: ProjectSide): string[] =>
  getVideoChatRoleTargets("out", side);

const pickRandomTarget = (targets: string[]): string | undefined => {
  if (targets.length === 0) return undefined;
  const index = Math.min(
    targets.length - 1,
    Math.floor(Math.random() * targets.length),
  );
  return targets[index];
};

export const pickVideoChatInputTarget = (
  side?: ProjectSide,
): string | undefined => pickRandomTarget(getVideoChatInputTargets(side));

export const pickVideoChatOutputTarget = (
  side?: ProjectSide,
): string | undefined => pickRandomTarget(getVideoChatOutputTargets(side));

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
  if (getVideoChatInputTargets().length === 0) {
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

  const target = pickVideoChatInputTarget();
  if (target === undefined) {
    activeSessionId = null;
    return false;
  }

  const lengthPayload = {
    sessionId,
    ...buildVideoChatLengthPayload(),
  };
  if (isTab5Client(target)) {
    await emitTab5Clip(target, lengthPayload);
  } else {
    videoChatRequestEmit(target, lengthPayload);
  }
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
// CHAT と同様、mirror も OUT 端末のみを対象にする。
const pickNonProjectMirrorTarget = (excludeId?: string): string | undefined => {
  const candidates = getVideoChatOutputTargets("normal");
  if (candidates.length === 0) return undefined;
  const excluding =
    excludeId !== undefined
      ? candidates.filter((id) => id !== excludeId)
      : candidates;
  return pickRandomTarget(excluding.length > 0 ? excluding : candidates);
};

const isTab5Client = (id: string): boolean =>
  clientState.client[id]?.tab5 === true;

type Tab5EmitPayload = {
  sessionId: string;
  length?: number;
  maxLength?: number;
  record?: boolean;
  sampleRate?: number;
};

// クリップを Tab5 向け MJPEG + PCM へ変換して送る。
// clip が無い場合は録画要求のみを送る。変換失敗時は送信しない。
const emitTab5Clip = async (
  target: string,
  payload: Tab5EmitPayload & { clip?: VideoChatClip },
  audioEnabled = true,
): Promise<void> => {
  const { clip, ...rest } = payload;
  if (clip === undefined) {
    videoChatTab5Emit(target, rest);
    return;
  }
  try {
    const converted = await webmToTab5Clip(clip.blob);
    videoChatTab5Emit(target, {
      ...rest,
      fps: converted.fps,
      frames: converted.frames,
      ...(audioEnabled && converted.audio !== undefined
        ? { audio: converted.audio }
        : {}),
    });
  } catch (err) {
    console.error("[videoChat] failed to encode clip for tab5:", err);
  }
};

// PROJECT モード時の映像のみ再生 (mirror)。Tab5 は全画面のみで音声なし。
const emitVideoChatMirror = async (
  target: string,
  data: {
    sessionId: string;
    clip: VideoChatClip;
    sampleRate: number;
    tile?: boolean;
    key?: string;
    position?: { top: number; left: number; width: number; height: number };
  },
): Promise<void> => {
  if (!isTab5Client(target)) {
    videoChatMirrorEmit(target, data);
    return;
  }
  await emitTab5Clip(
    target,
    {
      sessionId: data.sessionId,
      sampleRate: data.sampleRate,
      record: false,
      clip: data.clip,
    },
    false,
  );
};

// OUT 端末へクリップ再生を依頼し、IN でなければ録画リクエストを別途送る。
// 端末が IN と OUT の両方に含まれる場合は従来どおり再生と録画を同時に行う。
// Tab5 クライアントには MJPEG + PCM に変換して `videoChatTab5FromServer` を送る。
const requestVideoChatClip = async (
  sessionId: string,
  target: string,
  extra: {
    clip: VideoChatClip;
    sampleRate: number;
    tile?: boolean;
    key?: string;
    position?: { top: number; left: number; width: number; height: number };
  },
  side?: ProjectSide,
): Promise<void> => {
  const canRecord = isClientInVideoChatRole(target, "in");
  const payload = {
    sessionId,
    ...buildVideoChatLengthPayload(),
    ...extra,
    ...(canRecord ? {} : { record: false }),
  };
  if (isTab5Client(target)) {
    await emitTab5Clip(target, payload);
  } else {
    videoChatRequestEmit(target, payload);
  }

  if (canRecord) return;

  // OUT のみの端末が再生している間に、IN 端末へ次クリップの録画を依頼する。
  const inputTarget = pickVideoChatInputTarget(side);
  if (inputTarget === undefined) return;
  const inputPayload = {
    sessionId,
    ...buildVideoChatLengthPayload(),
  };
  if (isTab5Client(inputTarget)) {
    await emitTab5Clip(inputTarget, inputPayload);
  } else {
    videoChatRequestEmit(inputTarget, inputPayload);
  }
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
    const target = pickVideoChatOutputTarget();
    if (target === undefined) {
      await unshiftVideoChatClip(clip);
      console.warn("[videoChat] no stream client available; restored clip");
      return;
    }
    await requestVideoChatClip(sessionId, target, { clip, sampleRate });
    return;
  }

  const target = pickVideoChatOutputTarget(side);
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
    await requestVideoChatClip(sessionId, target, { clip, sampleRate }, side);
    for (const id of getVideoChatOutputTargets("project")) {
      await emitVideoChatMirror(id, { sessionId, clip, sampleRate, ...tile });
    }
    return;
  }

  // 0.3倍速未満: project 端末で音声＋映像 TILE、他の project 端末は映像のみ TILE、
  // ランダムな非 project 端末は映像のみ全画面。
  await requestVideoChatClip(
    sessionId,
    target,
    { clip, sampleRate, ...tile },
    side,
  );
  for (const id of getVideoChatOutputTargets("project")) {
    if (id === target) continue;
    await emitVideoChatMirror(id, { sessionId, clip, sampleRate, ...tile });
  }
  const mirrorTarget = pickNonProjectMirrorTarget(clip.from);
  if (mirrorTarget !== undefined) {
    await emitVideoChatMirror(mirrorTarget, { sessionId, clip, sampleRate });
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

/**
 * 対象端末の接続・PROJECT 切替・サンプルレート変更などで中継可能な端末が
 * 変わったときに、保留中クリップの中継再開を投げっぱなしで要求する。
 */
export const requestResumeVideoChatIfPending = (): void => {
  void resumeVideoChatIfPending().catch((err) => {
    console.error("[videoChat] failed to resume relay:", err);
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
  if (
    isVideoChatRoleConfigured("in") &&
    !isClientInVideoChatRole(from, "in")
  ) {
    console.warn("[videoChat] dropped upload from non-IN client:", from);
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

/**
 * Tab5 から `videoChatTab5FromClient` で届いた MJPEG + PCM の録画を
 * WebM (VP9 + Opus) へ変換し、既存のアップロード経路へ載せる。
 * セッション / IN ロールの検証は変換コストを避けるため事前にも行う。
 */
export const handleVideoChatTab5Upload = async (
  data: VideoChatTab5UploadDataType,
  from: string,
): Promise<void> => {
  if (activeSessionId === null || data.sessionId !== activeSessionId) {
    console.warn("[videoChat] dropped tab5 upload for inactive/stale session");
    return;
  }
  if (
    isVideoChatRoleConfigured("in") &&
    !isClientInVideoChatRole(from, "in")
  ) {
    console.warn("[videoChat] dropped tab5 upload from non-IN client:", from);
    return;
  }

  let webm: { blob: ArrayBuffer; mimeType: string };
  try {
    webm = await tab5ClipToWebm({
      frames: data.frames,
      audio: data.audio,
      fps: data.fps,
      lengthMs: data.length,
    });
  } catch (err) {
    console.error("[videoChat] failed to convert tab5 clip:", err);
    return;
  }

  // 変換中に停止・再開始されていないかは handleVideoChatUpload 側で再確認される。
  await handleVideoChatUpload(
    {
      sessionId: data.sessionId,
      container: "webm",
      mimeType: webm.mimeType,
      blob: webm.blob,
    },
    from,
  );
};
