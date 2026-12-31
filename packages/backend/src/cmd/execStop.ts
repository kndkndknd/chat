import { stopEmit, voiceEmit } from "../socket/ioEmit";
import {
  clientState,
  cmdState,
  streamState,
  currentState,
  previousState,
} from "../state";
import { wholeParams } from "../data/list/wholeParams";
import { clearLoop } from "../stream/loop/clearLoop";
import { clearPlaybackFilter } from "../stream/playbackFilter";
import {
  releaseAllFaceDetectOwnership,
  releaseAllFaceDetectStreams,
  releaseFaceDetectTarget,
} from "../scenario/faceDetectOwnership";
import { stopVideoChat } from "../media/videoChat";
import { stopVideoRecord } from "../media/videoRecord";
import { stopVideoPlayback } from "../media/videoPlayback";


export const execStop = (
  source: string,
  target?: "ALL" | "STREAM" | "CMD",
  client?: string
) => {
  if (source !== undefined && source !== "") {
    voiceEmit("STOP", source);
  }

  // 顔認識由来の所有権は、実際に停止する範囲だけ解除する。
  // - 全端末のコマンドを止める場合は全所有権を解除
  // - 部分停止では、ストリームは全停止されるためストリーム所有権だけ全解除し、
  //   コマンド・サイン波は停止した端末分だけ解除
  const stopsAllClients =
    client === undefined &&
    (clientState.client[source] === undefined ||
      !clientState.client[source].self);
  if (stopsAllClients) {
    releaseAllFaceDetectOwnership();
  } else {
    releaseAllFaceDetectStreams();
    const stoppedClient =
      client !== undefined
        ? Object.keys(clientState.client).includes(client)
          ? client
          : null
        : source;
    if (stoppedClient !== null) {
      releaseFaceDetectTarget(stoppedClient);
    }
  }

  // VIDEOCHAT のループも停止し、キューをクリアする。
  stopVideoChat();
  // VIDEORECORD / VIDEOPLAYBACK も停止する。VIDEORECORD の蓄積キューは残す。
  stopVideoRecord();
  stopVideoPlayback();

  wholeParams.targetArr = [];
  currentState.WHOLE = false;

  // stop cmd / sinewave | self判定あり
  if (client === undefined) {
    if (
      clientState.client[source] === undefined ||
      !clientState.client[source].self
    ) {
      Object.keys(clientState.client).forEach((element) => {
        stopEmit({fadeOutVal: cmdState.FADE.OUT, target: element === undefined ? "ALL" : element});
      });
      for (let cmd in currentState.cmd) {
        previousState.cmd[cmd] = currentState.cmd[cmd];
        currentState.cmd[cmd] = [];
      }
      previousState.sinewave = currentState.sinewave;
      currentState.sinewave = {};
    } else {
      stopEmit({fadeOutVal: cmdState.FADE.OUT, target: target === undefined ? "ALL" : target});
      for (let cmd in currentState.cmd) {
        if (currentState.cmd[cmd].includes(source)) {
          previousState.cmd[cmd] = currentState.cmd[cmd];
          currentState.cmd[cmd] = currentState.cmd[cmd].filter(
            (element) => element !== source
          );
        }
      }
      if (currentState.sinewave[source] !== undefined) {
        previousState.sinewave[source] = currentState.sinewave[source];
        delete currentState.sinewave[source];
      }
    }
  } else if (Object.keys(clientState.client).includes(client)) {
    stopEmit({fadeOutVal: cmdState.FADE.OUT, target: target === undefined ? "ALL" : target});
    for (let cmd in currentState.cmd) {
      if (currentState.cmd[cmd].includes(client)) {
        previousState.cmd[cmd] = currentState.cmd[cmd];
        currentState.cmd[cmd] = currentState.cmd[cmd].filter(
          (element) => element !== client
        );
      }
    }
    if (currentState.sinewave[client] !== undefined) {
      previousState.sinewave[client] = currentState.sinewave[client];
      delete currentState.sinewave[client];
    }
  }

  // stop stream
  for (let stream in currentState.stream) {
    previousState.stream[stream] = currentState.stream[stream];
    currentState.stream[stream] = false;
  }
  clearLoop();
  clearPlaybackFilter();
  Object.keys(streamState.target).forEach((element) => {
    streamState.target[element] = [];
  });
  Object.keys(streamState.pa).forEach((element)=> {
    streamState.pa[element] = false;
  })
};
