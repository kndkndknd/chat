import crypto from "crypto";
import { clientState } from "../state";
import {
  videoPlaybackEmit,
  videoPlaybackMirrorEmit,
  videoPlaybackStopEmit,
} from "../socket/ioEmit";
import { tileMeta } from "../clientSetting/tileLayout";
import {
  filterClientIdsBySide,
  routingSideForSampleRate,
  type ProjectSide,
} from "../project/projectMode";
import {
  getVideoRecordQueueLength,
  requeueVideoRecordChunk,
  shiftVideoRecordChunk,
  type VideoRecordChunk,
} from "../redis/videoRecordRedis";
import { getVideoChatPlaybackSampleRate } from "./videoChat";
import type { VideoPlaybackEndDataType } from "../../../../types";

export const PLAYBACK_TIMEOUT_MARGIN_MS = 5000;
export const MIN_PLAYBACK_TIMEOUT_MS = 5000;
const REFERENCE_SAMPLE_RATE = 44100;
const MIN_PLAYBACK_RATE = 4000 / REFERENCE_SAMPLE_RATE;
const MAX_PLAYBACK_RATE = 132300 / REFERENCE_SAMPLE_RATE;

type CurrentPlayback = {
  chunk: VideoRecordChunk;
  targetId: string;
  timer: ReturnType<typeof setTimeout>;
};

type PlaybackSession = {
  id: string;
  current: CurrentPlayback | null;
};

let activePlaybackSession: PlaybackSession | null = null;

let playbackTaskChain: Promise<void> = Promise.resolve();

const enqueuePlaybackTask = <T>(task: () => Promise<T>): Promise<T> => {
  const run = playbackTaskChain.then(task);
  playbackTaskChain = run.then(
    () => undefined,
    (err) => {
      console.error("[videoPlayback] queued task failed:", err);
    },
  );
  return run;
};

/**
 * 再生対象は登録クライアント全員。Tab5 は対象外。
 * 録画元の端末も再生対象に含める。
 */
export const getVideoPlaybackTargets = (): string[] =>
  Object.keys(clientState.client).filter(
    (id) => clientState.client[id] !== undefined && clientState.client[id].tab5 !== true,
  );

const pickRandomTarget = (targets: string[]): string | undefined => {
  if (targets.length === 0) return undefined;
  const index = Math.min(
    targets.length - 1,
    Math.floor(Math.random() * targets.length),
  );
  return targets[index];
};

export const calculatePlaybackTimeoutMs = (
  durationMs: number,
  sampleRate: number,
): number => {
  const safeDuration =
    Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 1500;
  const rate = Math.min(
    MAX_PLAYBACK_RATE,
    Math.max(MIN_PLAYBACK_RATE, sampleRate / REFERENCE_SAMPLE_RATE),
  );
  const expectedMs = Math.ceil(safeDuration / rate);
  return Math.max(
    MIN_PLAYBACK_TIMEOUT_MS,
    expectedMs + PLAYBACK_TIMEOUT_MARGIN_MS,
  );
};

type MirrorRequest = {
  id: string;
  tile?: ReturnType<typeof tileMeta>;
};

const buildMirrorRequests = (
  side: ProjectSide | undefined,
  allTargets: string[],
  mainTargetId: string,
): MirrorRequest[] => {
  if (side === undefined) return [];

  const projectIds = filterClientIdsBySide(
    allTargets,
    "project",
    clientState.client,
  );
  const normalIds = filterClientIdsBySide(
    allTargets,
    "normal",
    clientState.client,
  );

  if (side === "normal") {
    // 0.3倍速以上: project 端末は映像のみ TILE ミラー。
    const tile = tileMeta("VIDEOPLAYBACK");
    return projectIds.map((id) => ({ id, tile }));
  }

  // 0.3倍速未満: 他の project 端末は TILE ミラー、通常側の1台は全画面ミラー。
  const tile = tileMeta("VIDEOPLAYBACK");
  const mirrors: MirrorRequest[] = projectIds
    .filter((id) => id !== mainTargetId)
    .map((id) => ({ id, tile }));
  const normalMirror = pickRandomTarget(normalIds);
  if (normalMirror !== undefined) {
    mirrors.push({ id: normalMirror });
  }
  return mirrors;
};

const advancePlaybackLocked = async (sessionId: string): Promise<void> => {
  const session = activePlaybackSession;
  if (session === null || session.id !== sessionId) return;
  if (session.current !== null) return;

  const length = await getVideoRecordQueueLength();
  if (activePlaybackSession !== session) return;
  if (length === 0) {
    activePlaybackSession = null;
    return;
  }

  const sampleRate = getVideoChatPlaybackSampleRate();
  const side = routingSideForSampleRate(sampleRate);
  const allTargets = getVideoPlaybackTargets();
  if (allTargets.length === 0) {
    // 再生できる端末が接続するまでチャンクを取り出さず待機する。
    return;
  }
  const mainCandidates =
    side === undefined
      ? allTargets
      : filterClientIdsBySide(allTargets, side, clientState.client);
  const targetId = pickRandomTarget(mainCandidates);
  if (targetId === undefined) {
    // PROJECT モードで振り分け先の側に端末がいない場合は待機する。
    return;
  }

  const mirrors = buildMirrorRequests(side, allTargets, targetId);
  const mainTile = side === "project" ? tileMeta("VIDEOPLAYBACK") : undefined;

  const chunk = await shiftVideoRecordChunk();
  if (chunk === null) {
    if (activePlaybackSession === session) {
      activePlaybackSession = null;
    }
    return;
  }
  if (activePlaybackSession !== session) {
    // 停止やセッション切替と競合した場合は、取り出したチャンクを失わないよう戻す。
    try {
      await requeueVideoRecordChunk(chunk);
    } catch (err) {
      console.error("[videoPlayback] failed to requeue chunk after stop:", err);
    }
    return;
  }
  if (clientState.client[targetId] === undefined) {
    // 取り出し中に対象端末が切断した場合は、チャンクを戻して次の端末を選び直す。
    try {
      await requeueVideoRecordChunk(chunk);
    } catch (err) {
      console.error("[videoPlayback] failed to requeue chunk:", err);
    }
    if (activePlaybackSession === session) {
      await advancePlaybackLocked(session.id);
    }
    return;
  }

  const timeoutMs = calculatePlaybackTimeoutMs(chunk.durationMs, sampleRate);
  const timer = setTimeout(() => {
    void enqueuePlaybackTask(() => handleTimeoutLocked(session.id, chunk.id));
  }, timeoutMs);
  timer.unref?.();

  session.current = { chunk, targetId, timer };

  const payload = {
    playbackId: session.id,
    chunkId: chunk.id,
    clip: chunk,
    sampleRate,
    ...(mainTile ?? {}),
  };
  videoPlaybackEmit(targetId, payload);

  for (const mirror of mirrors) {
    if (clientState.client[mirror.id] === undefined) continue;
    videoPlaybackMirrorEmit(mirror.id, {
      playbackId: session.id,
      chunkId: chunk.id,
      clip: chunk,
      sampleRate,
      ...(mirror.tile ?? {}),
    });
  }
};

/**
 * 現在の再生がタイムアウトしたら、そのチャンクを破棄して次へ進む。
 */
const handleTimeoutLocked = async (
  sessionId: string,
  chunkId: string,
): Promise<void> => {
  const session = activePlaybackSession;
  if (session === null || session.id !== sessionId) return;
  const current = session.current;
  if (current === null || current.chunk.id !== chunkId) return;
  clearTimeout(current.timer);
  session.current = null;
  await advancePlaybackLocked(session.id);
};

/**
 * VIDEOPLAYBACK を開始する。実行中の再入力は無視する。
 */
export const startVideoPlayback = async (): Promise<boolean> => {
  if (activePlaybackSession !== null) return false;
  if (getVideoPlaybackTargets().length === 0) {
    console.warn("[videoPlayback] no stream client available");
    return false;
  }

  const session: PlaybackSession = {
    id: crypto.randomUUID(),
    current: null,
  };
  activePlaybackSession = session;

  await enqueuePlaybackTask(() => advancePlaybackLocked(session.id));
  return activePlaybackSession === session;
};

/**
 * 再生を停止する。再生中だったチャンクはキュー末尾へ戻し、キューは残す。
 */
export const stopVideoPlayback = (): void => {
  if (activePlaybackSession === null) return;
  const session = activePlaybackSession;
  activePlaybackSession = null;
  const current = session.current;
  session.current = null;
  if (current !== null) {
    clearTimeout(current.timer);
    void enqueuePlaybackTask(async () => {
      try {
        await requeueVideoRecordChunk(current.chunk);
      } catch (err) {
        console.error("[videoPlayback] failed to requeue chunk on stop:", err);
      }
    });
  }
  // メイン再生と TILE/全画面ミラーの両方を止める。
  videoPlaybackStopEmit();
};

export const isVideoPlaybackActive = (): boolean =>
  activePlaybackSession !== null;

/**
 * クライアントから再生終了通知を受け取る。
 * 正常終了はチャンクをキュー末尾へ戻して繰り返し、エラーは破棄する。
 */
export const handleVideoPlaybackEnd = (
  data: VideoPlaybackEndDataType,
  from: string,
): Promise<void> =>
  enqueuePlaybackTask(async () => {
    const session = activePlaybackSession;
    if (session === null || session.id !== data.playbackId) return;
    const current = session.current;
    if (
      current === null ||
      current.targetId !== from ||
      current.chunk.id !== data.chunkId
    ) {
      return;
    }

    clearTimeout(current.timer);
    session.current = null;

    if (data.reason === "ended") {
      try {
        await requeueVideoRecordChunk(current.chunk);
      } catch (err) {
        console.error("[videoPlayback] failed to requeue chunk:", err);
      }
    }

    if (activePlaybackSession !== session) return;
    await advancePlaybackLocked(session.id);
  });

export const handleVideoPlaybackClientDisconnect = (
  id: string,
): Promise<void> =>
  enqueuePlaybackTask(async () => {
    const session = activePlaybackSession;
    if (session === null || session.current === null) return;
    if (session.current.targetId !== id) return;
    clearTimeout(session.current.timer);
    // 切断時は該当チャンクを破棄する。
    session.current = null;
    await advancePlaybackLocked(session.id);
  });

/**
 * PROJECT 切替・SAMPLERATE 変更・端末接続などで振り分け先が変わったときに、
 * 待機中の再生を再開する。
 */
export const resumeVideoPlaybackIfPending = (): Promise<void> =>
  enqueuePlaybackTask(async () => {
    const session = activePlaybackSession;
    if (session === null || session.current !== null) return;
    await advancePlaybackLocked(session.id);
  });

export const requestResumeVideoPlaybackIfPending = (): void => {
  void resumeVideoPlaybackIfPending().catch((err) => {
    console.error("[videoPlayback] failed to resume playback:", err);
  });
};
