import crypto from "crypto";
import { clientState } from "../state";
import {
  erasePrintEmit,
  stringEmit,
  videoRecordRequestEmit,
  videoRecordStopEmit,
} from "../socket/ioEmit";
import {
  appendVideoRecordChunk,
  validateVideoRecordChunk,
  type VideoRecordChunk,
} from "../redis/videoRecordRedis";
import {
  VIDEO_RECORD_CHUNKS_PER_CLIENT,
  VIDEO_RECORD_MAX_LENGTH_MS,
  VIDEO_RECORD_MIN_LENGTH_MS,
} from "./videoRecordLimits";
import type {
  VideoRecordDoneDataType,
  VideoRecordUploadDataType,
} from "../../../../types";

export {
  VIDEO_RECORD_CHUNKS_PER_CLIENT,
  VIDEO_RECORD_MAX_LENGTH_MS,
  VIDEO_RECORD_MIN_LENGTH_MS,
} from "./videoRecordLimits";

type RecordTargetState = {
  nextSeq: number;
  done: boolean;
};

type RecordSession = {
  id: string;
  targets: Map<string, RecordTargetState>;
};

let activeRecordSession: RecordSession | null = null;

let recordTaskChain: Promise<void> = Promise.resolve();

const enqueueRecordTask = (task: () => Promise<void>): Promise<void> => {
  const run = recordTaskChain.then(task);
  recordTaskChain = run.catch((err) => {
    console.error("[videoRecord] queued task failed:", err);
  });
  return run;
};

/**
 * 録画対象は登録クライアント全員。Tab5 とストリームを持たない
 * noStream 端末は対象外。
 */
export const getVideoRecordTargets = (): string[] =>
  Object.keys(clientState.client).filter((id) => {
    const client = clientState.client[id];
    return client !== undefined && client.tab5 !== true && client.stream !== false;
  });

export const isVideoRecordActive = (): boolean => activeRecordSession !== null;

const allTargetsDone = (session: RecordSession): boolean => {
  for (const target of session.targets.values()) {
    if (!target.done) return false;
  }
  return true;
};

/**
 * VIDEORECORD を開始する。実行中の再入力は無視する。
 */
export const startVideoRecord = (): boolean => {
  if (activeRecordSession !== null) return false;

  const targets = getVideoRecordTargets();
  if (targets.length === 0) {
    console.warn("[videoRecord] no stream client available");
    return false;
  }

  const session: RecordSession = {
    id: crypto.randomUUID(),
    targets: new Map(
      targets.map((id) => [id, { nextSeq: 0, done: false }]),
    ),
  };
  activeRecordSession = session;

  // 送信中は全端末へ VIDEORECORD を表示する。
  stringEmit("VIDEORECORD", false);
  for (const target of targets) {
    videoRecordRequestEmit(target, {
      sessionId: session.id,
      totalChunks: VIDEO_RECORD_CHUNKS_PER_CLIENT,
      minMs: VIDEO_RECORD_MIN_LENGTH_MS,
      maxMs: VIDEO_RECORD_MAX_LENGTH_MS,
    });
  }
  return true;
};

/**
 * 実行中の録画セッションを停止する。蓄積済みキューは残す。
 */
export const stopVideoRecord = (): void => {
  if (activeRecordSession === null) return;
  activeRecordSession = null;
  videoRecordStopEmit();
  erasePrintEmit();
};

export const handleVideoRecordUpload = (
  data: VideoRecordUploadDataType,
  from: string,
): Promise<void> =>
  enqueueRecordTask(async () => {
    const session = activeRecordSession;
    if (session === null || session.id !== data.sessionId) {
      console.warn("[videoRecord] dropped upload for inactive/stale session");
      return;
    }
    const target = session.targets.get(from);
    if (target === undefined || target.done) {
      console.warn("[videoRecord] dropped upload from non-target client:", from);
      return;
    }
    if (data.seq !== target.nextSeq) {
      console.warn(
        `[videoRecord] dropped out-of-order upload from ${from}: expected ${target.nextSeq}, got ${data.seq}`,
      );
      return;
    }
    if (
      !Number.isFinite(data.durationMs) ||
      data.durationMs < VIDEO_RECORD_MIN_LENGTH_MS ||
      data.durationMs > VIDEO_RECORD_MAX_LENGTH_MS
    ) {
      console.warn("[videoRecord] dropped upload with invalid duration");
      return;
    }

    const chunk: VideoRecordChunk = {
      id: crypto.randomUUID(),
      container: data.container,
      mimeType: data.mimeType,
      blob: data.blob,
      from,
      createdAt: Date.now(),
      durationMs: data.durationMs,
    };
    try {
      validateVideoRecordChunk(chunk);
      await appendVideoRecordChunk(chunk);
    } catch (err) {
      console.error("[videoRecord] failed to store chunk:", err);
      return;
    }

    if (activeRecordSession !== session) return;

    target.nextSeq += 1;
    if (target.nextSeq >= VIDEO_RECORD_CHUNKS_PER_CLIENT) {
      target.done = true;
    }
    if (allTargetsDone(session)) {
      // 全端末の録画が終わったら VIDEORECORD 表示を消す。
      activeRecordSession = null;
      erasePrintEmit();
      return;
    }
    // 送信中は表示を維持するため、チャンク受信のたびに全端末へ再送する。
    stringEmit("VIDEORECORD", false);
  });

export const handleVideoRecordDone = (
  data: VideoRecordDoneDataType,
  from: string,
): Promise<void> =>
  enqueueRecordTask(async () => {
    const session = activeRecordSession;
    if (session === null || session.id !== data.sessionId) return;
    const target = session.targets.get(from);
    if (target === undefined) return;
    target.done = true;
    if (allTargetsDone(session)) {
      activeRecordSession = null;
      erasePrintEmit();
    }
  });

/**
 * 録画対象だったクライアントが切断したら対象から外し、全員終了なら
 * セッションを閉じる。
 */
export const handleVideoRecordClientDisconnect = (id: string): void => {
  const session = activeRecordSession;
  if (session === null) return;
  if (!session.targets.delete(id)) return;
  if (allTargetsDone(session)) {
    activeRecordSession = null;
    erasePrintEmit();
  }
};
