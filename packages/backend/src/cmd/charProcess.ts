import { clientState, previousState } from "../state";
import { receiveEnter } from "./receiveEnter";
import { execStop } from "./execStop";
import { metronomeBpmSet } from "./metronomeBpmSet";
import { cmdEmit, stringEmit, erasePrintEmit } from "../socket/ioEmit";
import { getLogCmd, resetCmdLogNum } from "../logging/getLogCmd";
import { cmdLogging } from "../logging/cmdLogging";
import {
  filterClientIdsBySide,
  isClientOnSide,
  isProjectMode,
} from "../project/projectMode";

// 直接 BASS を鳴らす入力（旧キーボード経路）もプロジェクトモードでは
// project 端末だけを宛先にする。
const resolveDirectBassTarget = (id: string): string => {
  if (!isProjectMode()) return id;
  if (isClientOnSide(id, "project", clientState.client)) return id;
  const candidates = filterClientIdsBySide(
    clientState.cmdClient,
    "project",
    clientState.client,
  );
  if (candidates.length === 0) return "";
  return candidates[Math.floor(Math.random() * candidates.length)];
};
// import { get } from "http";

// let cmdLogNum = 0;

export function charProcess(
  character: string,
  strings: string,
  id: string,
) {
  //console.log(character)
  if (character === "Enter") {
    receiveEnter(strings, id);
    resetCmdLogNum();
    strings = "";
  } else if (character === "ArrowUp" || character === "ArrowDown") {
    // if (character === "ArrowUp") {
    //   cmdLogNum++;
    // } else if (character === "ArrowDown" && cmdLogNum > 0) {
    //   cmdLogNum--;
    // }
    // strings = getLogCmd(cmdLogNum);
    strings = getLogCmd(character);
    stringEmit(strings, false);
  } else if (character === "Tab" || character === "ArrowRight") {
    // ioState?.io.emit("erasePrintFromServer", "");
    // stringEmit("", false);
    erasePrintEmit();
    strings = "";
  } else if (character === "ArrowLeft" || character === "Backspace") {
    strings = strings.slice(0, -1);
    stringEmit(strings, false);
    // ioState?.io.emit("stringsFromServer", { strings: strings, timeout: false });
  } else if (character === "Escape") {
    // const client: 'client' | 'sinewaveClient' = state.sinewaveMode ? "sinewaveClient" : "client";
    // console.log(client)
    // console.log("cmdLogging in Escape");
    cmdLogging("STOP");
    execStop(id, "ALL");
    strings = "";
  } else if (character === "BASS") {
    const target = resolveDirectBassTarget(id);
    if (target !== "") cmdEmit([target], { cmd: "BASS" });
    cmdLogging("BASS");
    previousState.text = "BASS";
  } else if (character === "BASSS") {
    // console.log("cmdLogging in BASS");
    cmdLogging("BASS");
    // console.log(
    //   "io.to(" + id + ').emit("cmdFromServer",{"cmd":"BASS","property":"HIGH"})'
    // );
    const target = resolveDirectBassTarget(id);
    if (target !== "") cmdEmit([target], { cmd: "BASS" });
    // ioState?.io.to(id).emit("cmdFromServer", { cmd: "BASS", property: "HIGH" });
    previousState.text = "BASSS";
  } else if (character === "ArrowDown") {
    strings = "";
  } else if (character === "ArrowUp") {
    // console.log("up arrow");
    // console.log(previousState.text);
    strings = previousState.text;
    stringEmit(strings, false);
    // ioState?.io.emit("stringFromServer", { strings: strings, timeout: false });
  } else if (character === " " && strings === "") {
    metronomeBpmSet(id);
  } else if (character === "Shift") {
  } else if (character != undefined) {
    strings = strings + character;
    // if (!state.emoji) {
    stringEmit(strings, false);
    // io.emit("stringsFromServer", { strings: strings, timeout: false });
    // } else {
    // stringEmit(io, emoji.random().emoji, false);
    // io.emit("stringsFromServer", { strings: strings, timeout: false });
    // }
  }
  // console.log(strings);
  return strings;
}
