import { chatPreparation } from "../stream/chatPreparation";
import { recordEmit } from "../stream/recordEmit";
import { voiceEmit } from "../socket/ioEmit";
import { execStream } from "../stream/execStream";
import { streamList } from "../data";
import { streamState, clientState } from "../state";
import {
  clearPlaybackFilter,
  setPlaybackFilter,
} from "../stream/playbackFilter";
import { getFaceMaskRunningStream } from "../faceMask/state";
import { isStreamBlockedByFaceMask } from "../faceMask/streamName";
import { releaseFaceDetectStream } from "../scenario/faceDetectOwnership";

export const execStreamPreparation = async (
  source: string,
  id: string,
  index?: number,
  from?: string,
  targetId?: string[],
  forcedTarget?: string,
  recorderIndex?: number,
): Promise<void> => {
  if (isStreamBlockedByFaceMask(source, getFaceMaskRunningStream())) {
    console.log(`[faceMask] ${source} playback blocked`);
    return;
  }

  // 通常コマンドからストリームを開始したら、顔認識由来の所有権は解除する。
  if (source === "CHAT" || streamList.includes(source)) {
    releaseFaceDetectStream(source);
  }

  // PLAYBACK の開始時だけ絞り込み条件を更新する。継続要求は
  // streamReqFromClient 側でこの条件を引き継ぐ。
  if (source === "PLAYBACK") {
    if (recorderIndex !== undefined) {
      setPlaybackFilter({ kind: "recorderIndex", index: recorderIndex });
    } else if (index !== undefined) {
      setPlaybackFilter({ kind: "recordIndex", index });
    } else {
      clearPlaybackFilter();
    }
  }

  // 強制宛先は target 配列にも反映し、2チャンク目以降の request でも
  // 同じ端末へ送り続けられるようにする。
  if (source !== "RECORD" && source !== "REC") {
    if (forcedTarget !== undefined && forcedTarget !== "") {
      streamState.target[source] = [forcedTarget];
    } else if (targetId) {
      streamState.target[source] = targetId;
    } else {
      if (!streamState.target[source]) {
        streamState.target[source] = [];
      }
      for (const clientId in clientState.client) {
        if (
          clientState.client[clientId].stream &&
          !streamState.target[source].includes(clientId)
        ) {
          streamState.target[source].push(clientId);
        }
      }
    }
  }

  if (source === "CHAT") {
    chatPreparation();
    voiceEmit(source, id);
  } else if (source === "RECORD" || source === "REC") {
    recordEmit();
    voiceEmit("RECORD", id);
  } else if (streamList.includes(source)) {
    console.log("in stream");

    // targetId が1件だけならその端末を強制宛先にする。
    // scenario などからは forcedTarget で明示的に指定できる。
    const resolvedTarget =
      forcedTarget ??
      (targetId !== undefined && targetId.length === 1
        ? targetId[0]
        : undefined);
    execStream(
      source,
      from ?? undefined,
      undefined,
      index,
      resolvedTarget,
      recorderIndex,
    );
    voiceEmit(source, id);
  }
};
