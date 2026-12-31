import {
  clientState,
  currentState,
  streamState,
  previousState,
  flagState,
} from "../state";

import { cmdList, parameterList, streamList } from "../data";

import { execStop } from "./execStop";
import { splitSpace } from "./splitSpace";
import { splitPlus } from "./splitPlus";
import { voiceEmit } from "../socket/ioEmit";
import { stringEmit, mediaRecReqEmit, voskCallEmit, cmdEmit, tileClearEmit } from "../socket/ioEmit";
import { clearTiles } from "../clientSetting/tileLayout";
import { loadScenario } from "../scenario/loadScenario";
import { execScenario } from "../scenario/execScenario";
import { cmdLogging } from "../logging/cmdLogging";
import { mergeStreamTarget } from "../stream/mergeStreamTarget";

import { execStreamPreparation } from "../cmd/execStreamPreparation";
import { execEnter } from "./execEnter";
import { execInit } from "./execInit";
import { execTorch, stopAllTorches } from "./execTorch";
import {
  handleFaceMaskCommand,
  isStreamCommandBlocked,
} from "../faceMask";
import { isFaceMaskRunning } from "../faceMask/state";

import { wholeEmit } from "../stream/wholeEmit";
import { toggleProjectMode } from "../project/projectCommand";
import { noiseCancel } from "./noiseCancel";
import { whisperCommand } from "./whisper";
import { isStatusCommand, runStatusCommand } from "./status";

export const receiveEnter = async (
  strings: string,
  id: string,
  // 顔認識など、通常と異なる宛先を明示したい場合の target 配列
  targetId?: string[],
  // state: cmdStateType
) => {
  // console.log("receiveEnter", strings, id);
  if (strings === undefined || strings === null) {
    return;
  }
  cmdLogging(strings);

  // FACEMASK 実行中は対象ストリームの再生開始を無効化する。
  // 再生中のバッファとマスク対象が混在しないようにするため、何も表示しない。
  if (isStreamCommandBlocked(strings.split(" "))) {
    console.log("[faceMask] stream playback blocked");
    return;
  }

  if (strings === "CHATASYNC") {
    const clientIds = Object.keys(clientState.client).sort(
      (a, b) => clientState.client[a].index - clientState.client[b].index
    );
    const messages = ["chat", "(async)"];
    clientIds.forEach((cid, idx) => {
      stringEmit(messages[idx] ?? "", false, cid);
    });
  } else if (strings === "FACEMASK") {
    // 引数なしは usage を表示する。FACEMASK PLAYBACK は splitSpace 側で処理する。
    handleFaceMaskCommand([strings], id);
  } else if (
    strings === "CHAT" ||
    strings === "RECORD" ||
    strings === "REC" ||
    streamList.includes(strings)
  ) {
    if (targetId !== undefined) {
      execStreamPreparation(strings, id, undefined, undefined, targetId);
    } else {
      execStreamPreparation(strings, id);
    }
  } else if (strings === "STEADY" || strings === "TORCH" || strings === "BLINK") {
    // TORCH は BLINK の別名（旧実装の常灯コマンドではない）。
    execTorch(strings === "STEADY" ? "steady" : "blink", undefined, id);
  } else if (isStatusCommand(strings)) {
    runStatusCommand(strings, id);
  } else if (strings.includes(" ") /*&& strings.split(" ").length < 4*/) {
    splitSpace(strings.split(" "), id);
  } else if (strings.includes("+")) {
    splitPlus(strings.split("+"));
  } else if (
    Object.keys(cmdList).includes(strings) ||
    Number.isFinite(Number(strings)) ||
    strings === "SINEWAVE" ||
    strings === "PREVIOUS" ||
    strings === "PREV" ||
    strings === "NO" ||
    strings === "NUMBER" ||
    strings === "SWITCH" ||
    strings === "ROTATE" ||
    strings === "CLOCK" ||
    strings === "SOLFEGGIO" ||
    strings === "FILTER" ||
    strings === "QUANTIZE" ||
    strings === "VIDEOCHAT" ||
    strings === "VIDEORECORD" ||
    strings === "VIDEOPLAYBACK" ||
    strings === "SELF" ||
    strings === "FACEDETECT" ||
    Object.keys(parameterList).includes(strings) ||
    strings === "TWICE" ||
    strings === "HALF" ||
    strings === "FUSEJI" ||
    strings === "EMOJI" ||
    strings === "LOOP" ||
    strings === "MUTE" ||
    strings === "UNMUTE"
  ) {
    execEnter(strings, id);
  } else if (strings === "STOP") {
    console.log("stop");
    // STOP の読み上げは入力者だけに送る。source に "" を渡すことで
    // execStop 側の voiceEmit を抑止する。
    voiceEmit(strings, id);
    execStop("", "ALL");
    stopAllTorches();
    // io.emit("quantizeFromServer", quantizeObj[client].stream);
  // } else if (
  //   Object.keys(parameterList).includes(strings) ||
  //   strings === "TWICE" ||
  //   strings === "HALF" ||
  //   strings === "FUSEJI" ||
  //   strings === "EMOJI"
  // ) {
  //   changeCmdParam(strings, id);
  } else if (strings === "INIT") {
    if (isFaceMaskRunning()) {
      stringEmit("INIT: FACEMASK RUNNING", true, id);
      return;
    }
    // 引数なしの INIT: 全バッファ削除 + Redis 永続化 state の初期化。
    // 完了すると execInit 内で "INIT DONE" を表示する。
    await execInit();
  } else if (strings === "START" || strings === "SCENARIO") {
    const scenario = await loadScenario();
    await execScenario(scenario);
  } else if (strings === "FLOATING") {
    streamState.floating = !streamState.floating;
    stringEmit("FLOATING: " + streamState.floating, true);
  } else if (strings === "TILE") {
    // TILEモード: 投影先クライアントにソース別タイルを描画する。
    // OFF時はタイル台帳と投影先の表示をクリアする。
    streamState.tile = !streamState.tile;
    if (!streamState.tile) {
      clearTiles();
      tileClearEmit();
    }
    stringEmit("TILE: " + streamState.tile, true);
  } else if (strings === "PROJECT") {
    toggleProjectMode(id);
  } else if (strings === "LATENCY") {
    cmdEmit(mergeStreamTarget(streamState), { cmd: "LATENCY" });
  } else if (strings === "MEDIARECORD") {
    console.log("MEDIARECORD CALL");
    // ioState?.io.emit("mediaRecReqFromServer");
    mediaRecReqEmit();
  } else if (strings === "VOSK") {
    console.log("VOSK CALL");
    // ioState?.io.emit("voskCallFromServer");
    voskCallEmit();
  } else if (strings === "WHOLE") {
    if(currentState.WHOLE){
      currentState.WHOLE = false;
      stringEmit("WHOLE CMD STOP", true);
    } else {
      currentState.WHOLE = true;
      wholeEmit();
      // stringEmit(io, "WHOLE CMD", true);
    }
  } else if (strings === "NOISECANCEL") {
    noiseCancel();
  } else if (strings === "WHISPER") {
    whisperCommand([], undefined, id);
  } else {
    voiceEmit(strings, id);
  }


  if (strings !== "STOP") {
    previousState.text = strings;
  }
};
