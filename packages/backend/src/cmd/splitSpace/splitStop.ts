import { stringEmit } from "../../socket/ioEmit";
import { cmdEmit } from "../../socket/ioEmit";
import { execStop } from "../execStop";
import { notTargetEmit } from "../notTargetEmit";
import {
  currentState,
  previousState,
  clientState,
  cmdState,
} from "../../state";
import { wholeParams } from "../../data/list/wholeParams";
import { stopStream } from "./stopStream";
import { stopAllTorches } from "../execTorch";
import { stopVideoChat } from "../../media/videoChat";
import { stopVideoRecord } from "../../media/videoRecord";
import { stopVideoPlayback } from "../../media/videoPlayback";

export const splitStop = (stringArr: string[]) => {
  console.log("splitStop", stringArr);
  // stringArr[0] === "STOP"
  if (
    stringArr.length === 2 &&
    Object.keys(currentState.stream).includes(stringArr[1])
  ) {
    console.log("stream stop", stringArr[1]);
    stopStream(stringArr[1]);
    stringEmit(stringArr[0] + " " + stringArr[1]);
  } else if (stringArr.length === 2 && stringArr[1] === "STREAM") {
    stopStream();
    stringEmit(stringArr[0] + " " + stringArr[1]);
  } else if (
    stringArr.length === 2 &&
    Object.keys(currentState.cmd).includes(stringArr[1])
  ) {
    console.log("cmd stop", stringArr);
    previousState.cmd[stringArr[1]] = currentState.cmd[stringArr[1]];
    currentState.cmd[stringArr[1]].forEach((cmdTarget) => {
      const cmd: { cmd: string; flag: boolean; fade?: number } = {
        cmd: stringArr[1],
        flag: false,
      };

      if (stringArr[1] === "WHITENOISE" || stringArr[1] === "FEEDBACK") {
        cmd.fade = cmdState.FADE.OUT;
      }
      console.log(cmdTarget, stringArr);
      cmdEmit([cmdTarget], cmd);
      notTargetEmit(cmdTarget, Object.keys(clientState.client));
    });
    currentState.cmd[stringArr[1]] = [];
  } else if (stringArr.length === 2 && stringArr[1] === "WHOLE") {
      wholeParams.targetArr = [];
      currentState.WHOLE = false;
  } else if (stringArr.length === 2 && stringArr[1] === "SINEWAVE") {
    previousState.sinewave = currentState.sinewave;
    Object.keys(currentState.sinewave).forEach((target) => {
      const sinewaveCmd = {
        cmd: "SINEWAVE",
        value: currentState.sinewave[target],
        flag: false,
        fade: cmdState.FADE.IN,
        portament: cmdState.PORTAMENT,
        gain: cmdState.GAIN.SINEWAVE,
      };
      cmdEmit([target], sinewaveCmd);
      notTargetEmit(target, Object.keys(clientState.client));
    });
    currentState.sinewave = {};
  } else if (stringArr.length === 2 && stringArr[1] === "VIDEOCHAT") {
    // VIDEOCHAT のみを停止する。他ストリーム・コマンド・torch は止めない。
    stopVideoChat();
    stringEmit(stringArr[0] + " " + stringArr[1]);
  } else if (stringArr.length === 2 && stringArr[1] === "VIDEORECORD") {
    // VIDEORECORD のみを停止する。蓄積済みキューは残す。
    stopVideoRecord();
    stringEmit(stringArr[0] + " " + stringArr[1]);
  } else if (stringArr.length === 2 && stringArr[1] === "VIDEOPLAYBACK") {
    // VIDEOPLAYBACK のみを停止する。キューは残し、録画は止めない。
    stopVideoPlayback();
    stringEmit(stringArr[0] + " " + stringArr[1]);
  } else if (
    stringArr.length === 2 &&
    (stringArr[1] === "CMD" || stringArr[1] === "COMMAND")
  ) {
    previousState.cmd = currentState.cmd;
    previousState.sinewave = currentState.sinewave;
    Object.keys(currentState.cmd).forEach((cmdTarget) => {
      currentState.cmd[cmdTarget].forEach((target) => {
        const cmd: { cmd: string; flag: boolean; fade?: number } = {
          cmd: cmdTarget,
          flag: false,
        };

        if (cmdTarget === "WHITENOISE" || cmdTarget === "FEEDBACK") {
          cmd.fade = cmdState.FADE.OUT;
        }
        cmdEmit([target], cmd);
        currentState.cmd[cmdTarget] = [];
      });
    });
    Object.keys(currentState.sinewave).forEach((key) => {
      const sinewaveCmd = {
        cmd: "SINEWAVE",
        value: currentState.sinewave[key],
        flag: false,
        fade: cmdState.FADE.IN,
        portament: cmdState.PORTAMENT,
        gain: cmdState.GAIN.SINEWAVE,
      };
      cmdEmit([key], sinewaveCmd);
    });
    currentState.sinewave = {};
  } else if (stringArr[1] === "ALL") {
    execStop("", "ALL");
    stopAllTorches();
  }
};
