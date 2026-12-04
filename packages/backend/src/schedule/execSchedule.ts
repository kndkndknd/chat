import { receiveEnter } from "../cmd/receiveEnter";
import { execStopCommand } from "../cmd/execStop";
import { clientState, currentState } from "../state";
import { stringEmit } from "../socket/ioEmit";

export const execSchedule = (cmdString) => {
  // 歯抜けがあっても安全なように、現存する index の配列からランダム選択する
  const indices = Object.keys(clientState.client).map(
    (id) => clientState.client[id].index
  );
  const pickedIndex = indices[Math.floor(Math.random() * indices.length)];
  const targetId = Object.keys(clientState.client).find(
    (id) => clientState.client[id].index === pickedIndex
  );
  const stringArr = cmdString.split(" ");
  if (
    Object.keys(currentState.cmd).includes(stringArr[stringArr.length - 1]) ||
    Object.keys(currentState.stream).includes(
      stringArr[stringArr.length - 1]
    ) ||
    /^([1-9]\d*|0)(\.\d+)?$/.test(stringArr[stringArr.length - 1])
  ) {
    receiveEnter(cmdString, targetId);
  } else if (stringArr[0] === "STOP") {
    if (stringArr.length === 1) {
      console.log("stoop", stringArr);
      // const client = "all";
      execStopCommand("", "ALL");
    }
  } else {
    stringEmit(
      cmdString,
      false,
    );
  }
};
