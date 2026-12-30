import { streamsRedis, streamList } from "../../data";
import { chatReceive } from "../chatReceive";
import { buffStateType } from "../../../../../types";
import { pushStateStream } from "../pushStateStream";
import { streamState, clientState } from "../../state";
import { isMaskedStreamName } from "../../faceMask/streamName";
import { isChatRoleConfigured, isClientInChatRole } from "../chatRole";

export const workletBufferFromClient = async (
  data: {
    video: string;
    audio: ArrayBuffer;
    source: string;
    bufferSize: number;
    index?: number;
  },
  id: string
) => {
  if (data.source !== "CHAT" && !streamList.includes(data.source)) {
    console.warn("rejected unknown stream source:", data.source);
    return;
  }
  if (isMaskedStreamName(data.source)) {
    console.warn("rejected read-only masked stream source:", data.source);
    return;
  }

  if (data.source === "CHAT") {
    // IN 指定時は IN に含まれる端末からの入力だけを受け付ける。
    if (isChatRoleConfigured("in") && !isClientInChatRole(id, "in")) {
      console.warn("rejected CHAT buffer from non-IN client:", id);
      return;
    }
    // ArrayBuffer の byteLength ではなく Float32 の frames 数で扱う。
    const bufferSize = data.audio.byteLength / Float32Array.BYTES_PER_ELEMENT;
    const buff: buffStateType = {
      source: data.source,
      video: data.video,
      audio: data.audio,
      bufferSize,
      duration: bufferSize / 44100,
      // CHAT の送信元を保持し、宛先選択・全画面 mirror の除外判定に使う。
      from: id,
    };
    console.log("debug: Received buffer from client for CHAT");
    chatReceive(buff);
  } else if (data.source === "TIMELAPSE") {
    const bufferSize = data.bufferSize || streamState.basisBufferSize;
    await streamsRedis.push("TIMELAPSE", {
      source: "TIMELAPSE",
      audio: data.audio,
      video: data.video,
      bufferSize,
      duration: bufferSize / 44100,
    });
    const idx = await streamsRedis.incrementIndex("TIMELAPSE");
    console.log("TIMELAPSE length: " + idx);
  } else if (data.source === "PLAYBACK") {
    const bufferSize = data.bufferSize || streamState.basisBufferSize;
    // 録音した端末の index を保存する。`PLAYBACK <client index>` は
    // この値でバッファを絞り込む。接続が切れた後も過去の録音を
    // 端末番号で再生できるよう、接続 ID ではなく index を保存する。
    const recorderIndex = clientState.client[id]?.index;
    await streamsRedis.push("PLAYBACK", {
      source: "PLAYBACK",
      audio: data.audio,
      video: data.video,
      bufferSize,
      duration: bufferSize / 44100,
      ...(data.index !== undefined ? { recordIndex: data.index } : {}),
      ...(recorderIndex !== undefined ? { recorderIndex } : {}),
    });
    const idx = await streamsRedis.incrementIndex("PLAYBACK");
    console.log(
      "RECORD length: " + idx,
      "recordIndex:",
      data.index,
      "recorderIndex:",
      recorderIndex,
    );
  } else {
    if (!(await streamsRedis.hasKey(data.source))) {
      await streamsRedis.initKey(data.source);
      pushStateStream(data.source);
    }
    const bufferSize = data.bufferSize || streamState.basisBufferSize;
    await streamsRedis.push(data.source, {
      source: data.source,
      audio: data.audio,
      video: data.video,
      bufferSize,
      duration: bufferSize / 44100,
      id
    });
    const idx = await streamsRedis.incrementIndex(data.source);
    console.log(`RECORD AS ${data.source} length: ${idx}`);
  }
};
