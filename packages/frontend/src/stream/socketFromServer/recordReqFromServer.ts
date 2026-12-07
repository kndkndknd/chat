import { audioWorkletState } from "../../state";

type RecordChunkState = {
  remaining: number;
};

const recordChunkStates: Record<string, RecordChunkState> = {};

// 録画要求を受けたら、録画終了までの送信チャンク数を source ごとに保持する。
const startRecord = (source: string, chunkCount: number): void => {
  recordChunkStates[source] = { remaining: chunkCount };
  audioWorkletState.chat.flag[source] = true;
};

export const clearRecordChunkStates = (): void => {
  for (const source of Object.keys(recordChunkStates)) {
    delete recordChunkStates[source];
  }
};

// 録画チャンクを送信するたびに呼ぶ。規定数に達したらその source の録画を止める。
export const recordChunkSent = (source: string): void => {
  const state = recordChunkStates[source];
  if (state === undefined) return;

  state.remaining -= 1;
  if (state.remaining > 0) return;

  delete recordChunkStates[source];
  audioWorkletState.chat.flag[source] = false;
  console.log(`stop record as ${source}`);
};

export const recordReqFromServer = (recordReq: {
  source: string;
  chunkCount: number;
  index?: number;
}) => {
  console.log("recordReq", recordReq);
  if (
    typeof recordReq?.source !== "string" ||
    !Number.isFinite(recordReq.chunkCount) ||
    recordReq.chunkCount <= 0
  ) {
    console.warn("invalid recordReqFromServer data:", recordReq);
    return;
  }

  const chunkCount = Math.floor(recordReq.chunkCount);
  if (chunkCount <= 0) {
    console.warn("invalid recordReqFromServer data:", recordReq);
    return;
  }

  // TIMELAPSE は新規記録しない。既存バッファの再生のみサポートする。
  if (recordReq.source === "TIMELAPSE") {
    console.warn("TIMELAPSE is not recorded");
    return;
  }

  if (recordReq.source === "PLAYBACK") {
    if (recordReq.index !== undefined) {
      audioWorkletState.chat.recordIndex.PLAYBACK = recordReq.index;
    }
    console.log(`start record as ${recordReq.source}`);
    startRecord(recordReq.source, chunkCount);
    return;
  }

  console.log("other");
  startRecord(recordReq.source, chunkCount);
};
