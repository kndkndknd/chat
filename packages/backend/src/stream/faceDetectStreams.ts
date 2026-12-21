import { filterStateType } from "../../../../types";
import { streamList, streamsRedis } from "../data";
import { glitchState, sampleRateState, streamState } from "../state";
import { faceDetectStreamBufferEmit } from "../socket/ioEmit";
import { isMaskedStreamName } from "../faceMask/streamName";
import { genEmptyBuff } from "./genEmptyBuff";

export type FaceDetectStreamBuffer = {
  source: string;
  audio: ArrayBuffer;
  video: string;
  bufferSize: number;
  duration: number;
  sampleRate: number;
  glitch: boolean;
  filter?: filterStateType;
};

// 顔認識ON時に全端末へ送る各ストリームの1バッファを組み立てる。
// バッファ未保存のストリームは空バッファで埋める。
export const toFaceDetectStreamBuffer = async (
  source: string,
): Promise<FaceDetectStreamBuffer> => {
  const entry = await streamsRedis.getRandom(source);
  const bufferSize = entry?.bufferSize ?? streamState.basisBufferSize;
  const audio =
    source === "EMPTY" ? genEmptyBuff() : (entry?.audio ?? genEmptyBuff());
  const filter = streamState.filter[source];

  return {
    source,
    audio,
    video: entry?.video ?? "",
    bufferSize,
    duration: entry?.duration ?? bufferSize / 44100,
    sampleRate: sampleRateState.sampleRate[source] ?? 44100,
    glitch: glitchState.glitch[source] ?? false,
    ...(filter ? { filter } : {}),
  };
};

// CHAT は端末ごとのローカル保持を使うため除外し、マスク済みの読み取り専用
// ストリームも送信対象外にする。
export const getFaceDetectStreamSources = (): string[] =>
  streamList.filter(
    (source) => source !== "CHAT" && !isMaskedStreamName(source),
  );

export const broadcastFaceDetectStreams = async (): Promise<void> => {
  for (const source of getFaceDetectStreamSources()) {
    const buffer = await toFaceDetectStreamBuffer(source);
    // 送信専用イベントなので、受信側は保存だけを行う。
    faceDetectStreamBufferEmit(buffer);
  }
};
