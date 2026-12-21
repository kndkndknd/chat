import { clientState, currentState, streamState } from "../../state";
import { cmdList, streamList } from "../../data";
import { execCmd } from "../execCmd";
import { recordEmit } from "../../stream/recordEmit";
import { execSinewave } from "../execSinewave";
import { execStream } from "../../stream/execStream";
import { releaseFaceDetectStream } from "../../scenario/faceDetectOwnership";
import { parameterChange } from "../../parameterChange";
import { notTargetEmit } from "../notTargetEmit";
import { stringEmit } from "../../socket/ioEmit";
import { chatPreparation } from "../../stream/chatPreparation";
import { splitQuantize } from "./splitQuantize";
import { numPaSwitch } from "./numPaSwitch";
import { pickupPaCmdTarget } from "../pickupCmdTarget";
import { getFaceMaskRunningStream } from "../../faceMask/state";
import { isStreamBlockedByFaceMask } from "../../faceMask/streamName";



export const splitPaTarget = (
  stringArr: Array<string>,
  arrTypeArr: Array<string>,
) => {
  if(Object.keys(cmdList).includes(stringArr[1])) {
    const cmd = cmdList[stringArr[1]];
    const targetArr = pickupPaCmdTarget(cmd)
    const target = targetArr[Math.floor(Math.random() * targetArr.length)]
    if(clientState.paCmdClient.includes(target)) {
    const currentTargetArr = currentState.cmd[cmd];
    const flag =
      currentTargetArr === undefined
        ? true
        : !currentTargetArr.includes(target);
    execCmd(cmd, target, flag)

    } else {
      stringEmit("target is not PA client")
    }
  } else if (arrTypeArr[1] === "number") {
    const cmd = "SINEWAVE";
    const targetArr = pickupPaCmdTarget(cmd)
    const target = targetArr[Math.floor(Math.random() * targetArr.length)]
    if(clientState.paCmdClient.includes(target)) {
    execSinewave(Number(stringArr[1]), target)
    } else {
      stringEmit("target is not PA client")
    }
  } else if (streamList.includes(stringArr[1])) {
    if (isStreamBlockedByFaceMask(stringArr[1], getFaceMaskRunningStream())) {
      console.log(`[faceMask] ${stringArr[1]} playback blocked`);
      return;
    }
    streamState.pa[stringArr[1]] = true
    releaseFaceDetectStream(stringArr[1]);
    execStream(stringArr[1])
  } else if (stringArr[1] === "CHAT") {
    streamState.pa.CHAT = true;
    chatPreparation();
  }
};

