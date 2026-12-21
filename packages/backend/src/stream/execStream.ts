import { buffStateType } from "../../../../types";
import {
  currentState,
  streamState,
  glitchState,
  sampleRateState,
  clientState,
  bpmState,
} from "../state";
import { streamsRedis } from "../data";
import { resolveStreamTarget } from "./resolveStreamTarget";
import { pickupPaStreamTarget } from "./pickupStreamTarget";
import { glitchStream } from "./glitchStream";
import { gridTimeoutVal } from "./gridTimeoutVal";
import { streamEmit, stringEmit } from "../socket/ioEmit";
import { tileMeta } from "../clientSetting/tileLayout";
import { randomRateForStream } from "./sampleRateRandomize";
import { clearPlaybackFilter } from "./playbackFilter";
import { getFaceMaskRunningStream } from "../faceMask/state";
import { isStreamBlockedByFaceMask } from "../faceMask/streamName";
import { releaseFaceDetectStream } from "../scenario/faceDetectOwnership";

// バッファ取得結果から送出用の最小フィールドを組み立てる。
// 取得できなかった場合は basisBufferSize の無音で埋める（従来動作）。
const toStreamBuff = (
  source: string,
  entry: buffStateType | null,
): buffStateType => {
  const bufferSize = entry?.bufferSize ?? streamState.basisBufferSize;
  return {
    source,
    bufferSize,
    audio: entry?.audio ?? new Float32Array(bufferSize).buffer,
    video: entry?.video ?? "",
    duration: entry?.duration ?? bufferSize / 44100,
  };
};

// 端末 index で絞り込んだ positions から次に送る位置を決める。
// RANDOM 中は同じ端末のバッファ内だけでランダム化する。
const nextRecorderPosition = async (
  source: string,
  positions: number[],
  from: string | undefined,
  recorderIndex: number,
): Promise<number> => {
  if (streamState.random[source]) {
    return positions[Math.floor(Math.random() * positions.length)];
  }
  const ordinal =
    from === undefined
      ? 0
      : (await streamsRedis.getRecorderCursor(source, recorderIndex)) %
        positions.length;
  await streamsRedis.setRecorderCursor(
    source,
    recorderIndex,
    (ordinal + 1) % positions.length,
  );
  return positions[ordinal];
};

export const execStream = async (
  source: string,
  from?: string,
  timestamp?: number,
  index?: number,
  target?: string,
  recorderIndex?: number,
) => {
  if (isStreamBlockedByFaceMask(source, getFaceMaskRunningStream())) {
    console.log(`[faceMask] ${source} playback blocked`);
    return;
  }

  // 通常コマンド・PA・PREVIOUS・splitPlus など、どの経路から開始しても
  // 顔認識由来のストリーム所有権を解除する。
  releaseFaceDetectStream(source);

  // PA / PREVIOUS / splitPlus など execStreamPreparation を経由せずに
  // 絞り込み無しで PLAYBACK を開始する経路では、前回の条件を引き継がない。
  if (
    source === "PLAYBACK" &&
    from === undefined &&
    index === undefined &&
    recorderIndex === undefined
  ) {
    clearPlaybackFilter();
  }

  const targetId = resolveStreamTarget(source, from, target);
  if (targetId === "") {
    console.log("no target", source, "from:", from, "target:", target);
    return;
  }

  console.log(`debug ${source} targetArr`, streamState.target[source]);
  console.log("from:", from);
  console.log("targetId", targetId);

  let buff: buffStateType;
  const buffLen = await streamsRedis.getLength(source);

  if (source === "EMPTY") {
    currentState.stream[source] = true;
    const audioBuff = new Float32Array(streamState.basisBufferSize);
    for (let i = 0; i < streamState.basisBufferSize; i++) {
      audioBuff[i] = 1.0;
    }
    const shifted = await streamsRedis.shift(source);
    buff = {
      source: source,
      bufferSize: streamState.basisBufferSize,
      audio: audioBuff.buffer,
      video: shifted?.video ?? "",
      duration: streamState.basisBufferSize / 44100,
    };
  } else if (buffLen > 0) {
    if (recorderIndex !== undefined) {
      // `PLAYBACK <client index>`: 指定端末が録音したバッファだけを再生する。
      // 該当が無い場合は全バッファへフォールバックせず停止する。
      const positions = await streamsRedis.getPositionsByRecorderIndex(
        source,
        recorderIndex,
      );
      if (positions.length === 0) {
        stringEmit(`NO BUFFER: ${source} ${recorderIndex}`, true);
        return;
      }
      currentState.stream[source] = true;
      const pos = await nextRecorderPosition(
        source,
        positions,
        from,
        recorderIndex,
      );
      const entry = await streamsRedis.get(source, pos);
      buff = toStreamBuff(source, entry);
      console.log(
        `recorderIndex ${recorderIndex} seek -> listPos ${pos} (${positions.length} buffers)`,
      );
    } else if (index !== undefined) {
      // index は recordIndex（録音セッションID）。faceDetect 用。
      // 同一 recordIndex のバッファをタイムスタンプ昇順で1つずつ送信する。
      const positions = await streamsRedis.getPositionsByRecordIndex(
        source,
        index,
      );
      if (positions.length === 0) {
        stringEmit(`NO BUFFER: ${source} ${index}`, true);
        return;
      }
      currentState.stream[source] = true;
      // recordIndex 専用カーソルで送出位置を管理する。
      // from === undefined は実行開始なので先頭（最古）から。
      // 継続時は前回の続き。末尾まで送ったら先頭に戻る。
      const ordinal =
        from === undefined
          ? 0
          : (await streamsRedis.getRecordCursor(source, index)) %
            positions.length;
      const pos = positions[ordinal];
      await streamsRedis.setRecordCursor(
        source,
        index,
        (ordinal + 1) % positions.length,
      );
      const entry = await streamsRedis.get(source, pos);
      buff = toStreamBuff(source, entry);
      console.log(
        `recordIndex ${index} seek -> listPos ${pos} (${ordinal + 1}/${positions.length})`,
      );
    } else {
      currentState.stream[source] = true;
      console.log("buff length:", buffLen);
      if (!streamState.random[source]) {
        if (timestamp !== undefined) {
          const closest = await streamsRedis.findClosestByTimestamp(source, timestamp);
          if (closest !== null) {
            await streamsRedis.setIndex(source, closest.firstIndex);
            buff = toStreamBuff(source, closest.entry);
            if (closest.firstIndex < buffLen - 1) {
              await streamsRedis.incrementIndex(source);
            } else {
              await streamsRedis.setIndex(source, 0);
            }
            console.log("timestamp seek index:", await streamsRedis.getIndex(source));
          }
        }
        if (buff === undefined) {
          const currentIndex = await streamsRedis.getIndex(source);
          const entry = currentIndex < buffLen ? await streamsRedis.get(source, currentIndex) : null;
          buff = toStreamBuff(source, entry);
          if (currentIndex < buffLen - 1) {
            await streamsRedis.incrementIndex(source);
          } else {
            await streamsRedis.setIndex(source, 0);
          }
          console.log("index:", await streamsRedis.getIndex(source));
        }
      } else {
        const entry = await streamsRedis.getRandom(source);
        buff = toStreamBuff(source, entry);
      }
    }
  } else {
    currentState.stream[source] = true;
    stringEmit("NO BUFFER", true);
  }
  if (buff) {
    const stream = {
      source: source,
      sampleRate: sampleRateState.sampleRate[source],
      glitch: glitchState.glitch[source] ? glitchState.glitch[source] : false,
      filter: streamState.filter[source],
      ...buff,
      ...(index !== undefined ? { index } : {}),
    };
    if (glitchState.glitch[source] && stream.video && stream.video.length > 0) {
      stream.video = await glitchStream(stream.video);
    }

    if (sampleRateState.randomrate[source]) {
      stream.sampleRate = randomRateForStream(source);
    }
    // console.log("sampleRateState", sampleRateState);
    if (!stream.video) console.log("not video");
    // console.log(
    //   "bpmState, gridFlag:",
    //   bpmState[targetId]?.stream?.[source]?.gridFlag,
    // );
    if (!bpmState[targetId]?.stream?.[source]?.gridFlag) {
      ioEmitStreamFromServer(stream, targetId, source);
    } else {
      const timeOutVal = gridTimeoutVal(source, targetId);
      setTimeout(() => {
        if (currentState.stream[source]) {
          ioEmitStreamFromServer(stream, targetId, source);
        }
      }, timeOutVal);
    }
  } else {
    console.log("no buffer");
  }
};

const projectionTargetId = (): string | undefined =>
  Object.keys(clientState.client).find(
    (key) => clientState.client[key].projection,
  );

const ioEmitStreamFromServer = async (stream, targetId, source) => {
  console.log("targetId", targetId);

  // TILEモード（旧 floating を統合）。映像フレームを投影先クライアントの
  // タイルとして描画する。投影先自身が送出先の場合もタイル情報を付与して
  // 送り、通常の最大化描画・消去パスに流れないようにする。
  const tileEnabled = streamState.tile || streamState.floating;
  const projectionId = projectionTargetId();

  if (tileEnabled && projectionId !== undefined) {
    const meta = tileMeta(source, stream.from ?? stream.id);
    if (targetId === projectionId) {
      // 投影先自身が送出先。タイル描画後に投影先から次のフレームを
      // 要求させるため request を付与する（ストリームを止めないため）。
      streamEmit({ ...stream, ...meta, request: true }, targetId);
    } else {
      // 通常クライアントへ送出（次フレームはこのクライアントが要求する）。
      // 投影先へは映像のみのミラーを送る（音声は通常クライアントが担当）。
      streamEmit(stream, targetId);
      streamEmit({ ...stream, ...meta, mirror: true }, projectionId);
    }
    return;
  }

  streamEmit(stream, targetId);
};

export const paStreamEmit = async (
  source: string,
) => {
  currentState.stream[source] = true;
  console.log(`debug ${source} targetArr`, streamState.target[source]);
  const targetId = pickupPaStreamTarget();
  if (targetId === "") {
    return;
  }

  let buff: buffStateType;
  const buffLen = await streamsRedis.getLength(source);

  if (source === "EMPTY") {
    const audioBuff = new Float32Array(streamState.basisBufferSize);
    for (let i = 0; i < streamState.basisBufferSize; i++) {
      audioBuff[i] = 1.0;
    }
    const shifted = await streamsRedis.shift(source);
    buff = {
      source: source,
      bufferSize: streamState.basisBufferSize,
      audio: audioBuff.buffer,
      video: shifted?.video ?? "",
      duration: streamState.basisBufferSize / 44100,
    };
  } else {
    console.log("buff length:", buffLen);
    if (buffLen > 0) {
      if (!streamState.random[source]) {
        const index = await streamsRedis.getIndex(source);
        const entry = index < buffLen ? await streamsRedis.get(source, index) : null;
        const bufferSize = entry?.bufferSize ?? streamState.basisBufferSize;
        buff = {
          source: source,
          bufferSize: bufferSize,
          audio: entry?.audio ?? new Float32Array(bufferSize).buffer,
          video: entry?.video ?? "",
          duration: entry?.duration ?? bufferSize / 44100,
        };
        if (index < buffLen - 1) {
          await streamsRedis.incrementIndex(source);
        } else {
          await streamsRedis.setIndex(source, 0);
        }
        console.log("index:", await streamsRedis.getIndex(source));
      } else {
        const entry = await streamsRedis.getRandom(source);
        const bufferSize = entry?.bufferSize ?? streamState.basisBufferSize;
        buff = {
          source: source,
          bufferSize: bufferSize,
          audio: entry?.audio ?? new Float32Array(bufferSize).buffer,
          video: entry?.video ?? "",
          duration: entry?.duration ?? bufferSize / 44100,
        };
      }
    } else {
      stringEmit("NO BUFFER", true);
    }
  }
  if (buff) {
    const stream = {
      source: source,
      sampleRate: sampleRateState.sampleRate[source],
      glitch: glitchState.glitch[source] ? glitchState.glitch[source] : false,
      filter: streamState.filter[source],
      ...buff,
    };
    if (glitchState.glitch[source] && stream.video && stream.video.length > 0) {
      stream.video = await glitchStream(stream.video);
    }

    if (sampleRateState.randomrate[source]) {
      stream.sampleRate = randomRateForStream(source);
    }
    console.log("sampleRateState", sampleRateState);
    if (!stream.video) console.log("not video");
    console.log(
      "bpmState, gridFlag:",
      bpmState[targetId]?.stream?.[source]?.gridFlag
    );
    if (!bpmState[targetId]?.stream?.[source]?.gridFlag) {
      ioEmitStreamFromServer(stream, targetId, source);
    } else {
      const timeOutVal = gridTimeoutVal(source, targetId);
      setTimeout(() => {
        if (currentState.stream[source]) {
          ioEmitStreamFromServer(stream, targetId, source);
        }
      }, timeOutVal);
    }
  } else {
    console.log("no buffer");
  }
};
