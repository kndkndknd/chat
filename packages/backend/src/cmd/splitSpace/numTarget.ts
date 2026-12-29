import { clientState, currentState, streamState } from "../../state";
import { cmdList, streamList } from "../../data";
import { execCmd } from "../execCmd";
import { recordEmit } from "../../stream/recordEmit";
import { execSinewave } from "../execSinewave";
import { parameterChange } from "../../parameterChange";
import { notTargetEmit } from "../notTargetEmit";
import { stringEmit } from "../../socket/ioEmit";
import { chatPreparation } from "../../stream/chatPreparation";
import { splitQuantize } from "./splitQuantize";
import { numPaSwitch } from "./numPaSwitch";
import { execStreamPreparation } from "../execStreamPreparation";
import { splitBeat } from "../../stream/quantize/splitBeat";
import { execChangeBPM } from "../../bpm/changeBpm";
import { parseMuteFlag, setMute } from "../mute";
import { noiseCancel } from "../noiseCancel";
import { whisperCommand } from "../whisper";
import { execTorch } from "../execTorch";
import { videoChatTargetCommand } from "../videoChatTarget";

export const numTarget = (
  targetArr: Array<string>,
  stringArr: Array<string>,
  arrTypeArr: Array<string>,
  source?: string,
) => {
  console.log("num target: ", stringArr);
  // 送信先を指定したコマンド/SINEWAVE
  // 20230923 sinewave modeの動作を記載
  // const target = Object.keys(clientState.client)[Number(stringArr[0])];

  if (
    arrTypeArr[0] === "string" &&
    Object.keys(cmdList).includes(stringArr[0])
  ) {
    for (const target of targetArr) {
      if (clientState.cmdClient.includes(target)) {
        const cmd = cmdList[stringArr[0]];
        const currentTargetArr = currentState.cmd[cmd];
        console.log("currend cmd", currentTargetArr);
        const flag =
          currentTargetArr === undefined
            ? true
            : !currentTargetArr.includes(target);
        execCmd(cmd, target, flag);
      } else {
        stringEmit("target is not cmd client", true, target);
      }
    }
  } else if (
    arrTypeArr[0] === "string" &&
    (streamList.includes(stringArr[0]) || stringArr[0] === "CHAT")
  ) {
    console.log("target stream");
    execStreamPreparation(stringArr[0], undefined, undefined, undefined, targetArr);
    // streamState.target[stringArr[0]] = [target];
    // console.log(`set ${stringArr[0]} stream`, streamState.target[stringArr[0]]);
    // if (stringArr[1] === "CHAT") {
    //   chatPreparation();
    // } else {
    //   streamEmit(stringArr[1], undefined, undefined, undefined, target);
    // }
  } else if (stringArr[0] === "RECORD" || stringArr[0] === "REC") {
    for (const target of targetArr) {
      recordEmit(target);
    }
  } else if (arrTypeArr[0] === "number") {
    for (const target of targetArr) {
      // console.log("target number", target);
      // console.log("stringArr[0]", stringArr[0]);
      execSinewave(Number(stringArr[0]), target);
    }
  } else if (stringArr[0] === "VOICE") {
    // console.log("VOICE", target);
    if (stringArr.length === 1) {
      for (const target of targetArr) {
        parameterChange("VOICE", { source: target });
      }
    } else {
      if (
        stringArr[1] === "ON" ||
        stringArr[1] === "TRUE" ||
        stringArr[1] === "ENABLE"
      ) {
        for (const target of targetArr) {
          parameterChange("VOICE", { source: target, value: 1 });
        }
      } else {
        for (const target of targetArr) {
          parameterChange("VOICE", { source: target, value: 0 });
        }
      }
    }
  } else if (stringArr[0] === "NOISECANCEL") {
    // <index> NOISECANCEL: 指定クライアントだけを単純トグルする。
    for (const target of targetArr) {
      if (target === undefined) continue;
      noiseCancel(target);
    }
  } else if (stringArr[0] === "WHISPER") {
    // <index> WHISPER [ON|OFF]: 指定クライアントだけをトグル／指定状態にする。
    whisperCommand(stringArr.slice(1), targetArr, source);
  } else if (stringArr[0] === "VIDEOCHAT") {
    // <index> VIDEOCHAT TRUE|FALSE: 番号で指定した端末の対象状態を操作する。
    // 文字列の消去・通知は videoChatTargetCommand 側で行う。
    videoChatTargetCommand(stringArr.slice(1), targetArr, source);
    return;
  } else if (
    stringArr[0] === "STEADY" ||
    stringArr[0] === "TORCH" ||
    stringArr[0] === "BLINK"
  ) {
    execTorch(
      stringArr[0] === "STEADY" ? "steady" : "blink",
      targetArr,
      source,
    );
  } else if (stringArr[0] === "QUANTIZE") {
    splitQuantize(stringArr.slice(1), targetArr);
  } else if (stringArr[0] === "BEAT" && (arrTypeArr[1] === "number" || stringArr[1] === "RANDOM")) {
    const arg = stringArr[1] === "RANDOM" ? "RANDOM" : Number(stringArr[1]);
    if(stringArr.length === 2) {
      for (const target of targetArr) {
        if (target === undefined) continue;
        splitBeat(arg, {target});
      }
    } else if(stringArr.length === 3 && arrTypeArr[2] === "string") {
      for (const target of targetArr) {
        if (target === undefined) continue;
        splitBeat(arg, {target, stream: stringArr[2]});
      }
    }
  } else if (stringArr[0] === "BPM" && arrTypeArr[1] === "number") {
    // BPM <number>
    for (const target of targetArr) {
      if (target === undefined) continue;
      execChangeBPM(Number(stringArr[1]), {target});
      stringEmit(`BPM:${Number(stringArr[1])}`, true, target);
    }
  // } else if (stringArr[0] === "PA") {
  //   for (const target of targetArr) {
  //     numPaSwitch(target);
  //   }
  // } else if (stringArr[0] === "GPS") {
  //   for (const target of targetArr) {
  //     ioState?.io.to(target).emit("gpsFlagFromServer");
  //   }
  // } else if (stringArr[0] === "ACCELARATE") {
  //   for (const target of targetArr) {
  //     ioState?.io.to(target).emit("accelarateFlagFromServer");
  //   }
  } else if (stringArr[0] === "MUTE" || stringArr[0] === "UNMUTE") {
    // MUTE / UNMUTE は全端末共通。target 指定は受け付けるが、適用は全体。
    const flag = parseMuteFlag(stringArr[0], stringArr[1]);
    if (flag === undefined) {
      for (const target of targetArr) {
        if (target !== undefined) {
          stringEmit(
            `${stringArr[0]}: invalid argument ${stringArr[1]}`,
            true,
            target,
          );
        }
      }
    } else if (targetArr.some((target) => target !== undefined)) {
      setMute(flag);
    }
  } else {
    for (const target of targetArr) {
    stringEmit("not cmd", true, target);
    }
  }
  notTargetEmit(targetArr, Object.keys(clientState.client));

};
