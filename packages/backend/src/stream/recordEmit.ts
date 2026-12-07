import { currentState, cmdState } from "../state";
import { pushStateStream } from "./pushStateStream";
import { streamsRedis } from "../redis/streamsRedis";
import { recordReqEmit, voiceEmit } from "../socket/ioEmit";

let recordIndex = 0;

export const getRecordIndex = (): number => recordIndex;

// サーバ起動時に呼ぶ。recordIndex はプロセスメモリ常駐のため、再起動すると 0 に戻る。
// 一方 Redis には過去セッションの recordIndex が残っているので、そのまま 0 から
// 採番し直すと既存バッファと index が衝突する（再生グルーピングが壊れる）。
// 起動時に保存済みの最大 recordIndex + 1 から再開して衝突を防ぐ。
export const initRecordIndex = async (): Promise<void> => {
  try {
    const max = await streamsRedis.getMaxRecordIndex("PLAYBACK");
    recordIndex = max === null ? 0 : max + 1;
    console.log(
      `[initRecordIndex] restored recordIndex = ${recordIndex} (stored max = ${max})`,
    );
  } catch (e) {
    console.error("[initRecordIndex] failed, fallback to 0", e);
    recordIndex = 0;
  }
};

// 録画は時間ではなく、クライアントが送信する録画チャンク数で区切る。
export const RECORD_CHUNK_COUNT = 30;

type RecordWindow = {
  source: string;
  index?: number;
  chunkCount: number;
  // クライアントごとの受信チャンク数。全端末へ録画要求しても合算で
  // 早く終わらないよう、端末単位で数える。いずれかの端末が規定数に
  // 達した時点で録画ウィンドウを閉じる（各端末は自分で 30 個で止まる）。
  received: Map<string, number>;
};

let recordWindow: RecordWindow | null = null;

const startRecordWindow = (source: string, index?: number): void => {
  recordWindow = {
    source,
    index,
    chunkCount: RECORD_CHUNK_COUNT,
    received: new Map(),
  };
};

export const cancelRecordWindow = (): void => {
  recordWindow = null;
  currentState.RECORD = false;
};

// クライアントから届いた録画チャンクを数え、規定数に達したら RECORD を戻す。
export const recordChunkReceived = (
  clientId: string,
  source: string,
  index?: number,
): void => {
  const window = recordWindow;
  if (window === null || window.source !== source) return;
  // index 付きの録画要求（PLAYBACK）は、古い index のチャンクを数えない。
  if (window.index !== undefined && window.index !== index) return;

  const count = (window.received.get(clientId) ?? 0) + 1;
  window.received.set(clientId, count);
  if (count < window.chunkCount) return;

  recordWindow = null;
  currentState.RECORD = false;
};

export const recordEmit = (target?: string, textPrint?: boolean) => {
  console.log("target", target);
  // if (!currentState.RECORD) {
  currentState.RECORD = true;
  const index = recordIndex;
  startRecordWindow("PLAYBACK", index);
  if (target && target !== undefined) {
    console.log(`target: ${target}`);
    recordReqEmit({source: "PLAYBACK", chunkCount: RECORD_CHUNK_COUNT, index: index, textPrint: textPrint ?? true}, target);
  } else {
    console.log("all");
    recordReqEmit({source: "PLAYBACK", chunkCount: RECORD_CHUNK_COUNT, index: index});
  }
  recordIndex++;
  // クライアントは受信したチャンク数で録画を止める。サーバ側も同じ数を
  // 受信した時点で RECORD を戻す（古い index のチャンクは数えない）。
  if (cmdState.VOICE.length > 0) {
    cmdState.VOICE.forEach((element) => {
      //          io.to(element).emit('voiceFromServer', 'RECORD')
      voiceEmit("RECORD", element);
    });
  }
};

export const recordAsOtherEmit = (
  // state: cmdStateType,
  source: string,
  target?: string,
) => {
  // TIMELAPSE は新規記録しない。既存バッファの再生のみサポートする。
  if (source === "TIMELAPSE") {
    console.warn("TIMELAPSE is not recorded");
    return;
  }

  console.log("target", target);
  if (!currentState.RECORD) {
    console.log(`start record as ${source}`);
    currentState.RECORD = true;
    startRecordWindow(source);
    pushStateStream(source);
    if (target && target !== undefined) {
      console.log(`target: ${target}`);
      recordReqEmit({source: source, chunkCount: RECORD_CHUNK_COUNT}, target);
    } else {
      console.log("all");
      recordReqEmit({source: source, chunkCount: RECORD_CHUNK_COUNT});
    }
    if (cmdState.VOICE.length > 0) {
      cmdState.VOICE.forEach((element) => {
        //          io.to(element).emit('voiceFromServer', 'RECORD')
        voiceEmit(source, element);
      });
    }
  } else {
    console.log(`stop record as ${source}`);
    cancelRecordWindow();
  }
};
