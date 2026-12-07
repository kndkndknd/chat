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
import { endWebRtcCall } from "../webRTC/callSession";
import { cancelRecordWindow } from "../stream/recordEmit";


export const execStop = (
  source: string,
  target?: "ALL" | "STREAM" | "CMD",
  client?: string
) => {
  if (source !== undefined && source !== "") {
    voiceEmit("STOP", source);
  }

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
  // 録画チャンクが 30 個に達する前に停止した場合も、録画ウィンドウを閉じる。
  cancelRecordWindow();
  clearLoop();
  Object.keys(streamState.target).forEach((element) => {
    streamState.target[element] = [];
  });
  Object.keys(streamState.pa).forEach((element)=> {
    streamState.pa[element] = false;
  })
};

// STOP コマンド用。通常の停止に加えて WebRTC 通話も終了する。
// 顔認識シナリオ内部の execStop は通話の発生元を区別するため、この関数を使わない。
export const execStopCommand = (
  source: string,
  target?: "ALL" | "STREAM" | "CMD",
  client?: string,
) => {
  try {
    execStop(source, target, client);
  } finally {
    endWebRtcCall("stop");
  }
};
