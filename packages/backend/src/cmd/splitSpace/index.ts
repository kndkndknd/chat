import { clientState, cmdState, streamState, glitchState } from "../../state";
import { ioState } from "../../state/states/ioState";
import { streamList, parameterList, streamsRedis } from "../../data";
import { execCmd } from "../execCmd";
import { execSinewave } from "../execSinewave";
import { parameterChange } from "../../parameterChange";
import { parseMuteFlag, setMute } from "../mute";
import { whisperCommand } from "../whisper";
import { videoChatTargetCommand } from "../videoChatTarget";

import { cmdEmit } from "../../socket/ioEmit";
import {
  stringEmit,
  voiceEmit,
  voiceGenderEmit,
  timelapseEmit,
  tileClearEmit,
} from "../../socket/ioEmit";
import { clearTiles } from "../../clientSetting/tileLayout";
// import { putString } from "./putString";

// import { insertStream } from "../../mongoAccess/insertStream";
// import { findStream } from "../../mongoAccess/findStream";
import { numTarget } from "./numTarget";
import { fadeCmd } from "./fadeCmd";
import { splitStop } from "./splitStop";
import { solo } from "./solo";
import { splitPaTarget } from "./splitPaTarget";

import { recordEmit, recordAsOtherEmit } from "../../stream/recordEmit";
import { chatPreparation } from "../../stream/chatPreparation";
import { execStream } from "../../stream/execStream";
import { helpPrint } from "../help";
import { getLiveStream } from "../../stream/getLiveStream";
import { getTimeLine } from "./getTimeLine";
import { connectTest, switchCramp } from "../../arduinoAccess/arduinoAccess";
// import { uploadStreamModule } from "../../stream/uploadModule/uploadStream";
import { uploadStream } from "../../stream/uploadModule/uploadStream";
import {
  beginUpload,
  endUpload,
} from "../../stream/uploadModule/uploadState";
// import { voiceEmit } from "../voiceEmit";

import { loadScenario } from "../../scenario/loadScenario";
import { execScenario } from "../../scenario/execScenario";
import { bufferSizeChange } from "../../stream/bufferSizeChange";
import { glitchChange } from "../../parameterChange/glitchChange";
import { modulationByBPM } from "./modulationByBPM";

import { putLogFile } from "../../logging/putLogFile";
import { text } from "stream/consumers";
import { splitQuantize } from "./splitQuantize";
import { setAllFaceDetection } from "../faceDetectCommand";

import { scheduleSplitCmd } from "../../schedule/scheduleSplitCmd";
import { getScheduleFromSplitSpace } from "../../schedule/getScheduleFromSplitSpace";
import { deleteLog } from "../../logging/deleteLog";
import { getTypeArr } from "./getTypeArr";
import { clampGain, isGainKey } from "../gainValue";
import { glitchParam } from "./glitchParam";

import { initRedis } from "../../redis/initRedis";
import { execInit } from "../execInit";

import { splitBeat } from "../../stream/quantize/splitBeat";
import { splitRandomRate } from "./splitRandomRate";
import { splitModulation } from "./splitModulation";
import { splitArduino } from "./splitArduino";
import { splitVoskCmd } from "./splitVoskCmd";
import { splitRotate } from "./splitRotate";
import { clearChatTargets, setChatTargetIndices } from "../chatTargetCommand";
import { splitToPostgres } from "./splitToPostgres";
import { splitPlaybackWithIndex } from "./splitPlaybackWithIndex";
import { clearPlaybackFilter } from "../../stream/playbackFilter";
import {
  filterClientIdsBySide,
  routingSideForSineFrequency,
} from "../../project/projectMode";

import { execChangeBPM } from "../../bpm/changeBpm";
import {
  handleFaceMaskCommand,
  isStreamCommandBlocked,
} from "../../faceMask";
import {
  getFaceMaskRunningStream,
  isFaceMaskRunning,
} from "../../faceMask/state";
import {
  isMaskedStreamName,
  toMaskedStreamName,
} from "../../faceMask/streamName";


export const splitSpace = async (
  stringArr: Array<string>,
  // state: cmdStateType,
  source?: string,
) => {
  const arrTypeArr = getTypeArr(stringArr);
  // console.log(arrTypeArr)
  // console.log(stringArr)

  if (stringArr[0] === "FACEMASK") {
    handleFaceMaskCommand(stringArr, source);
    return;
  }

  if (stringArr[0] === "CHAT") {
    // CHAT IN / CHAT OUT は設定変更のみ（CHAT の開始/停止はしない）。
    if (stringArr[1] === "ALL") {
      clearChatTargets(source);
    } else if (stringArr[1] === "IN" || stringArr[1] === "OUT") {
      const raw = stringArr.slice(2).join(" ").trim();
      setChatTargetIndices(
        stringArr[1],
        raw === "" ? undefined : raw,
        source,
      );
    }
    return;
  }

  if (isFaceMaskRunning()) {
    // FACEMASK 実行中は対象ストリームの再生開始を無効化する。
    if (isStreamCommandBlocked(stringArr)) {
      console.log("[faceMask] stream playback blocked");
      return;
    }
    const runningStream = getFaceMaskRunningStream();
    if (
      stringArr[0] === "CLEAR" &&
      (stringArr[1] === "BUFFER" ||
        stringArr[1] === "REDIS" ||
        (runningStream !== null &&
          (stringArr[1] === runningStream ||
            stringArr[1] === toMaskedStreamName(runningStream))))
    ) {
      stringEmit(`CLEAR ${stringArr[1]}: FACEMASK RUNNING`, true, source);
      return;
    }
    // 同じストリームへのUPLOADはRedisキーを丸ごと差し替えるため、
    // FACEMASK中のLSETと競合しないようブロックする。
    if (
      stringArr[0] === "UPLOAD" &&
      runningStream !== null &&
      stringArr[1] === runningStream
    ) {
      stringEmit(`UPLOAD ${stringArr[1]}: FACEMASK RUNNING`, true, source);
      return;
    }
    if (stringArr[0] === "INIT") {
      stringEmit("INIT: FACEMASK RUNNING", true, source);
      return;
    }
  }

  if (stringArr[0] === "WHISPER") {
    // WHISPER / WHISPER ON / WHISPER OFF（全端末対象）。
    whisperCommand(stringArr.slice(1), undefined, source);
  } else if (stringArr[0] === "VIDEOCHAT") {
    // VIDEOCHAT TRUE / FALSE: 入力端末を中継対象に追加 / 除外する。
    videoChatTargetCommand(stringArr.slice(1), undefined, source);
  } else if (stringArr[0] === "MUTE" || stringArr[0] === "UNMUTE") {
    // MUTE ON / MUTE OFF / UNMUTE のような引数付き指定。
    const flag = parseMuteFlag(stringArr[0], stringArr[1]);
    if (flag === undefined) {
      stringEmit(`${stringArr[0]}: invalid argument ${stringArr[1]}`, true, source);
    } else {
      setMute(flag);
    }
  } else if (arrTypeArr[0] === "number") {
    const target = Object.keys(clientState.client).find(
      (key) => clientState.client[key].index === Number(stringArr[0])
    );

    numTarget([target],stringArr.splice(1), arrTypeArr.splice(1), source);
    if (stringArr[1] !== "VOICE") {
      voiceEmit(
        stringArr.slice(1).join(" "),
        source !== undefined ? source : "all",
      );
    }
  } else if (
    (stringArr[0].includes(",") && getTypeArr(stringArr[0].split(",")).every((type) => type === "number")) 
    || (stringArr[0].includes("-") && getTypeArr(stringArr[0].split("-")).every((type) => type === "number"))
  ) {
    const targetArr = stringArr[0].split(",").map((numStr) => {
      return Object.keys(clientState.client).find(
        (key) => clientState.client[key].index === Number(numStr.trim())
      );
    });
    numTarget(targetArr, stringArr.splice(1), arrTypeArr.splice(1), source);
    if (stringArr[1] !== "VOICE") {
      voiceEmit(
        stringArr.slice(1).join(" "),
        source !== undefined ? source : "all",
      );
    }
  // } else if (
  //   (stringArr[1] === "CHAT" ||
  //     (streamList.includes(stringArr[1]) && stringArr[0] !== "GET")) &&
  //   (stringArr[0].includes("-") || arrTypeArr[0] === "number")
  // ) {
  //   console.log("route", stringArr);
  //   const targetArr = stringArr[0].split("-");
  //   if (
  //     targetArr.length > 1 &&
  //     targetArr.every((el) => {
  //       return !isNaN(Number(el)) && el !== "";
  //     })
  //   ) {
  //     console.log("targetArr", targetArr);
  //     const targetIdArr = targetArr.map((el) => {
  //       return Object.keys(clientState.client)[Number(el)];
  //     });
  //     console.log("targetIdArr", targetIdArr);
  //     streamState.target[stringArr[1]] = targetIdArr;
  //     console.log(streamState.target);
  //     if (stringArr[1] === "CHAT") {
  //       console.log("debug");
  //       chatPreparation();
  //     } else {
  //       streamEmit(stringArr[1]);
  //     }
    // }
  } else if (Object.keys(parameterList).includes(stringArr[0])) {
    // RANDOMのみRATEとSTREAMがあるので個別処理
    if (stringArr[0] === "GLITCH") {
      glitchChange(glitchParam(stringArr[1], Object.keys(glitchState.glitch)));
    } else if (stringArr[0] === "RANDOM") {
      splitRandomRate(stringArr);
    } else if (stringArr[0] === "VOICE") {
      //  } else if (stringArr[0] === 'VOICE' && stringArr.length === 2 && arrTypeArr[1] === 'string') {
      if (stringArr[1] === "MALE" || stringArr[1] === "FEMALE") {
        const gender = stringArr[1] === "MALE" ? "male" : "female";
        cmdState.voiceGender = gender;
        stringEmit(`VOICE: ${gender}`);
        voiceGenderEmit(gender);
        if (stringArr.length > 2) {
          const voiceText = stringArr.slice(2).join(" ");
          if (source !== undefined) {
            voiceEmit(voiceText, source);
          } else {
            voiceEmit(voiceText, "all");
          }
        }
      } else if (stringArr[1] === "JA" || stringArr[1] === "JP") {
        cmdState.voiceLang = "ja-JP";
        stringEmit("VOICE: ja-JP");
        if (stringArr.length > 2) {
          const voiceText = stringArr.slice(2).join(" ");
          if (source !== undefined) {
            voiceEmit(voiceText, source);
          } else {
            voiceEmit(voiceText, "all");
          }
        }
      } else if (stringArr[1] === "EN" || stringArr[1] === "US") {
        cmdState.voiceLang = "en-US";
        stringEmit("VOICE: en-US");
        if (stringArr.length > 2) {
          const voiceText = stringArr.slice(2).join(" ");
          if (source !== undefined) {
            voiceEmit(voiceText, source);
          } else {
            voiceEmit(voiceText, "all");
          }
        }
      } else {
        const voiceText = stringArr.slice(1).join(" ");
        if (source !== undefined) {
          voiceEmit(voiceText, source);
        } else {
          voiceEmit(voiceText, "all");
        }
      }
    } else {
      let argVal: number;
      let argProp: string;
      console.log(stringArr);
      console.log(arrTypeArr);
      if (stringArr.length === 2 && arrTypeArr[1] === "number") {
        argVal = Number(stringArr[1]);
      } else if (stringArr.length === 2 && arrTypeArr[1] === "string") {
        argProp = stringArr[1];
      } else if (stringArr.length === 3) {
        if (arrTypeArr[1] === "string" && arrTypeArr[2] === "number") {
          argProp = stringArr[1];
          argVal = Number(stringArr[2]);
        // } else if (
        //   stringArr[0] === "BPM" &&
        //   arrTypeArr[1] === "number" &&
        //   arrTypeArr[2] === "number"
        // ) {
        //   argProp = stringArr[1];
        //   argVal = Number(stringArr[2]);
        }
      }
      parameterChange(parameterList[stringArr[0]], {
        value: argVal,
        property: argProp,
      });
      // stringEmit(io, stringArr[0] + " " + stringArr[1]);
    }
  } else if (stringArr[0] === "ALL") {
    voiceEmit(stringArr.join(" "), source !== undefined ? source : "all");

    if (stringArr[1] === "MUTE" || stringArr[1] === "UNMUTE") {
      const flag = parseMuteFlag(stringArr[1], stringArr[2]);
      if (flag === undefined) {
        stringEmit(`${stringArr[1]}: invalid argument ${stringArr[2]}`, true, source);
      } else {
        setMute(flag);
      }
    } else if (stringArr[1] === "FACEDETECT") {
      // ALL FACEDETECT [ON|TRUE|OFF|FALSE]: 全端末の顔認識を開始 / 停止する。
      const arg = stringArr[2]?.toUpperCase();
      if (arg === undefined || arg === "ON" || arg === "TRUE") {
        setAllFaceDetection(true);
      } else if (arg === "OFF" || arg === "FALSE") {
        setAllFaceDetection(false);
      } else {
        stringEmit(
          `FACEDETECT: invalid argument ${stringArr[2]}`,
          true,
          source,
        );
      }
    } else if (arrTypeArr[1] === "string" && !streamList.includes(stringArr[1])) {
      clientState.cmdClient.forEach((client, index) => {
        execCmd(stringArr[1], client);
      });
    } else if (arrTypeArr[1] === "number") {
      const frequency = Number(stringArr[1]);
      const side = routingSideForSineFrequency(frequency);
      const targets =
        side === undefined
          ? clientState.cmdClient
          : filterClientIdsBySide(
              clientState.cmdClient,
              side,
              clientState.client,
            );
      targets.forEach((client) => {
        execSinewave(frequency, client);
      });
    } else if (streamList.includes(stringArr[1])) {
      streamState.target[stringArr[1]] = [];
      execStream(stringArr[1]);
    } else if (stringArr[1] === "CHAT") {
      streamState.target["CHAT"] = clientState.streamClient;
      chatPreparation();
    }
  } else if (stringArr[0] === "BEAT" && (arrTypeArr[1] === "number" || stringArr[1] === "RANDOM")) {
    // BEAT (number | "RANDOM") [stream]
    const arg = stringArr[1] === "RANDOM" ? "RANDOM" : Number(stringArr[1]);
    if(stringArr.length === 2) {
      splitBeat(arg);
    } else if(stringArr.length === 3 && arrTypeArr[2] === "string") {
      splitBeat(arg, {stream: stringArr[2]});
    }
  } else if (stringArr[0] === "BPM" && arrTypeArr[1] === "number") {
    if(stringArr.length === 2) {
      execChangeBPM(Number(stringArr[1]));
    }
  } else if (
    stringArr[0] === "BUFFER" ||
    (stringArr[0] === "BUFFERSIZE" && arrTypeArr[1] === "number")
  ) {
    const input = Number(stringArr[1]);
    streamState.basisBufferSize = bufferSizeChange(input);
    stringEmit(`BufferSize: ${streamState.basisBufferSize}`);
  } else if (stringArr[0] === "CLEAR" || stringArr[0] === "INIT") {
    if (stringArr[0] === "INIT" && !stringArr[1]) {
      // "INIT " のように末尾スペース付きで送られた場合も引数なし INIT とする。
      await execInit();
    } else if (stringArr[1] === "BUFFER" || stringArr[1] === "REDIS") {
      const allKeys = await streamsRedis.getAllKeys();
      for (const stream of allKeys) {
        if (
          stream !== "CHAT" &&
          stream !== "EMPTY" &&
          stream !== "KICK" &&
          stream !== "SNARE" &&
          stream !== "HAT"
        ) {
          await streamsRedis.clear(stream);
        }
      }
      // PLAYBACK バッファを消したので、再生中の絞り込み条件も解除する。
      clearPlaybackFilter();
    } else if (streamList.includes(stringArr[1])) {
      await streamsRedis.clear(stringArr[1]);
      if (stringArr[1] === "PLAYBACK") {
        clearPlaybackFilter();
      }
    } else if (stringArr[1] === "INDEX") {
      const allKeys = await streamsRedis.getAllKeys();
      for (const stream of allKeys) {
        await streamsRedis.setIndex(stream, 0);
      }
    }
    // } else if (stringArr[0] === "FADE" && Object.keys(cmdList).includes(stringArr[1])) {
  } else if (stringArr[0] === "FADE") {
    fadeCmd(stringArr, arrTypeArr);
    voiceEmit(stringArr.join(" "), source);
  } else if (
    stringArr[0] === "GAIN" &&
    stringArr.length === 3 &&
    isGainKey(stringArr[1]) &&
    arrTypeArr[2] === "number"
  ) {
    const value = clampGain(Number(stringArr[2]));
    cmdState.GAIN[stringArr[1]] = value;
    // グローバルミキサー: コマンドからの変更も全クライアントへ即時反映する。
    ioState.io?.emit("gainFromServer", cmdState.GAIN);
    stringEmit(stringArr[1] + " GAIN: " + value);
  } else if (
    stringArr[0] === "GAIN" &&
    isGainKey(stringArr[1])
  ) {
    // 値の表示のみ。GAIN <key> <value> は上の分岐で処理済み。
    stringEmit(
      `${stringArr[1]} GAIN: ${String(cmdState.GAIN[stringArr[1]])}`,
      true,
    );

    // } else if (stringArr[0] === 'FIND' && stringArr.length === 3) {
    // findStream(stringArr[1], stringArr[2], io);
  } else if (stringArr[0] === "GET" || stringArr[0] === "YOUTUBE") {
      stringEmit(`GETTING ${stringArr.slice(1).join(" ")}...`, true);
      if (stringArr[1] === "LIVESTREAM") {
        if (stringArr.length === 2) {
          const result = await getLiveStream("LIVESTREAM");
          console.log("get livestream", result);
          if (result) {
            stringEmit("GET LIVESTREAM: SUCCESS");
          } else {
            stringEmit("GET LIVESTREAM: FAILED");
          }
        } else {
          const qWord = stringArr.slice(1).join(" ");
          console.log("qWord", qWord);
          const result = await getLiveStream("LIVESTREAM", qWord);
          console.log("get livestream", result);
          if (result) {
            stringEmit("GET LIVESTREAM: SUCCESS");
          } else {
            stringEmit("GET LIVESTREAM: FAILED");
          }
        }
      } else {
        const result = await getLiveStream(stringArr[1]);
        console.log("get livestream as ", stringArr[1], result);
        if (result) {
          stringEmit("GET LIVESTREAM: SUCCESS");
        } else {
          stringEmit("GET LIVESTREAM: FAILED");
        }
      }
    // }
  } else if (stringArr[0] === "HELP") {
    helpPrint(stringArr.slice(1));
  } else if (stringArr[0] === "INSERT" || stringArr[0] === "FIND") {
    splitToPostgres(stringArr, arrTypeArr);
  } else if (stringArr[0] === "LOG") {
    if (
      stringArr[1] === "FILE" ||
      stringArr[1] === "PUT" ||
      stringArr[1] === "EXPORT"
    ) {
      const result = await putLogFile();
      if (result) {
        stringEmit("LOG: PUT SUCCESS");
      } else {
        stringEmit("LOG: PUT FAILED");
      }
    } else if (stringArr[1] === "IMPORT") {
      const result = getScheduleFromSplitSpace(stringArr);
      if (!result) {
        stringEmit("LOG: IMPORT FAILED");
      }
    } else if (stringArr[1] === "CLEAR") {
      deleteLog();
    }
  } else if (stringArr[0] === "PA") {
    splitPaTarget(stringArr, arrTypeArr);
  } else if (stringArr[0] === "PLAYBACK" && arrTypeArr[1] === "number") {
    await splitPlaybackWithIndex(Number(stringArr[1]));

  } else if (stringArr[0] === "QUANTIZE") {
    splitQuantize(stringArr.splice(1));
  } else if (
    stringArr[0] === "RECORD" &&
    stringArr[1] === "AS" &&
    stringArr.length === 3
  ) {
    if (isMaskedStreamName(stringArr[2])) {
      stringEmit(
        `RECORD AS ${stringArr[2]}: MASKED STREAM IS READ ONLY`,
        true,
        source,
      );
    } else {
      recordAsOtherEmit(stringArr[2]);
    }
  } else if (stringArr[0] === "ROTATE") {
    splitRotate("rotation", stringArr.splice(1));
  } else if (stringArr[0] === "SCENARIO" || stringArr[0] === "START") {
    const scenario = await loadScenario(stringArr[1]);
    await execScenario(scenario);
  } else if (stringArr[1] === "SOLO") {
    solo(stringArr, arrTypeArr);
  } else if (stringArr[0] === "STOP") {
    voiceEmit(stringArr.join(" "), source);

    splitStop(stringArr);
    // } else if (stringArr[0] === "FADE") {
  } else if (stringArr[0] === "SWITCH" || stringArr[0] === "ARDUINO") {
    splitRotate("vibration", stringArr.splice(1));
    // splitArduino(stringArr);
  } else if (stringArr[0] === "TILE" && stringArr[1] === "CLEAR") {
    // TILEモード: タイル台帳を破棄し、投影先の全タイルを消去する。
    clearTiles();
    tileClearEmit();
    stringEmit("TILE: CLEARED", true);
  } else if (stringArr[0] === "TIMELAPSE") {
    console.log("timelapse split", stringArr[1]);
    if (stringArr[1] === "FALSE" || stringArr[1] === "OFF") {
      timelapseEmit("FALSE");
    } else if (stringArr[1] === "TRUE" || stringArr[1] === "ON") {
      timelapseEmit("TRUE");
    } else if (stringArr[1] === "GET" || stringArr[1] === "FETCH") {
      timelapseEmit("GET");
    }
  } else if (stringArr[0] === "UPLOAD" && stringArr.length == 2) {
    const streamName = stringArr[1];
    if (isMaskedStreamName(streamName)) {
      stringEmit(`UPLOAD ${streamName}: MASKED STREAM IS READ ONLY`, true, source);
      return;
    }
    if (!beginUpload(streamName)) {
      stringEmit(`UPLOAD ${streamName}: ALREADY UPLOADING`, true, source);
      return;
    }

    try {
      voiceEmit(stringArr.join(" "), source);

      // const uploadResult = await uploadStream(stringArr);
      // uploadStream(stringArr, io);
      const result = await uploadStream(stringArr);
      console.log(result);
      stringEmit(result, true);
    } finally {
      endUpload(streamName);
    }
  } else if (stringArr[0] === "VOSK") {
    splitVoskCmd(stringArr.splice(1), arrTypeArr.splice(1), source);
  } else if (stringArr[0].includes(":")) {
    scheduleSplitCmd(stringArr, source);
  } else if (
    arrTypeArr[1] === "number" &&
    (stringArr[0] === "MODULATION" || stringArr[0] === "MOD")
  ) {
    splitModulation(stringArr, arrTypeArr);
  } else {
    stringEmit(stringArr.join(" "), false);
    if (cmdState.VOICE.length > 0) {
      console.log("voiceEmit split space");
      voiceEmit(stringArr.join(" "), "scenario");
    }
  }
};
