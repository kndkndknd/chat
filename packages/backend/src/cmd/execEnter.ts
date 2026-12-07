
import { execCmd } from "./execCmd";
// import { voiceEmit } from "./voiceEmit";
import { execSinewave } from "./execSinewave";
import { m5Switch } from "../rotate/m5Access";
import { m5State } from "../rotate/m5State";

import { cmdList } from "../data";
import { clientState, bpmState, streamState, flagState } from "../state";
import { quantizeCmd } from "../stream/quantize";
import { stringEmit, emojiEmit, torchCmdEmit, voiceEmit } from "../socket/ioEmit";
import { setMute } from "./mute";
import { emitClientSettings } from "../clientSetting/clientSettingsEmit";
import { persistFacedetection } from "../clientSetting/faceDetectPersistence";
import {
  enableNightMode,
  disableNightMode,
  isNightModeActive,
} from "../nightMode/nightMode";

import { parameterList } from "../data";
import { sinewaveChange } from "./sinewaveChange";
import { portamentChange } from "../parameterChange/portamentChange";
import { sampleRateChange } from "../parameterChange/sampleRateChange";
import { glitchChange } from "../parameterChange/glitchChange";
import { randomStreamOrder } from "../parameterChange/randomStreamOrder";
import { voiceChange } from "../parameterChange/voiceChange";
import { gridChange } from "../bpm/gridChange";
import { loopToggle } from "../stream/loop/loopToggle";
import {
  endWebRtcCall,
  getActiveWebRtcCall,
  startWebRtcCall,
} from "../webRTC/callSession";

const findClientIdByIndex = (index: number): string | undefined =>
  Object.keys(clientState.client).find(
    (clientId) => clientState.client[clientId].index === index,
  );

// WEBRTC コマンドの共通処理。targetIndex が指定された場合は、
// コマンドを入力した端末 (id) と指定 index の端末を通話させる。
// 自分の index が指定された場合はランダムな相手を選ぶ。
export const execWebRtcCommand = (
  id: string,
  targetIndex?: number,
): void => {
  const client = clientState.client[id];
  if (!client) {
    stringEmit("WEBRTC: client is not registered", true, id);
    return;
  }

  const targetSpecified = targetIndex !== undefined;

  const active = getActiveWebRtcCall();
  if (
    active &&
    (active.offererId === id || active.answererId === id) &&
    !targetSpecified
  ) {
    endWebRtcCall("hangup");
    stringEmit("WEBRTC: ended", true, id);
    return;
  }

  if (client.stream === false) {
    stringEmit("WEBRTC: no stream client", true, id);
    return;
  }

  let targetId: string | undefined;
  if (targetSpecified) {
    const foundId = findClientIdByIndex(targetIndex);
    if (!foundId) {
      stringEmit(`WEBRTC: client ${targetIndex} is not registered`, true, id);
      return;
    }
    // 自分の数字が指定された場合は targetId を渡さず、ランダム選択にする。
    if (foundId !== id) {
      const target = clientState.client[foundId];
      if (target.snowLeopard) {
        stringEmit("WEBRTC: target is not available", true, id);
        return;
      }
      if (target.stream === false) {
        stringEmit("WEBRTC: target has no stream", true, id);
        return;
      }
      targetId = foundId;
    }
  }

  // 番号指定ありの場合は、通話中でも現在の通話を置換して新しい相手にかける。
  const call = targetSpecified
    ? startWebRtcCall(id, "command", targetId)
    : startWebRtcCall(id, "command");
  if (!call) {
    stringEmit("WEBRTC: no peer available", true, id);
    return;
  }
  stringEmit(
    targetSpecified && targetId
      ? `WEBRTC: calling ${targetIndex}`
      : "WEBRTC: calling",
    true,
    id,
  );
};

export const execEnter = async (
  strings: string,
  id: string
): Promise<void> => {
  if (Object.keys(cmdList).includes(strings)) {
    console.log("in cmd");
    voiceEmit(cmdList[strings], id);
    if (id !== "all" && clientState.client[id] !== undefined && clientState.client[id].self) {
      execCmd(cmdList[strings], id);
    } else {
      execCmd(cmdList[strings]);
    }
  } else if (Object.keys(parameterList).includes(strings)) {
    const param = parameterList[strings]
    const arg = { source: id };
    switch (param) {
      case "PORTAMENT":
        portamentChange(arg);
        break;
      case "SAMPLERATE":
        sampleRateChange(arg);
        break;
      case "GLITCH":
        glitchChange(arg);
        break;
      case "GRID":
        gridChange(arg);
        break;
      case "RANDOM":
        randomStreamOrder();
        break;
      case "VOICE":
        voiceChange(arg);
        break;
    }
  } else if (strings === "FILTER") {
    for (const stream in streamState.filter) {
      streamState.filter[stream].flag = !streamState.filter[stream].flag;
    }
    console.log(streamState.filter);
    stringEmit("FILTER: TOGGLED", true);
  } else if (strings === "FUSEJI" || strings === "EMOJI") {
    flagState.emoji = !flagState.emoji;
    emojiEmit(flagState.emoji);
  } else if (strings === "LOOP") {
    console.log("LOOP");
    loopToggle();
  } else if (strings === "MUTE" || strings === "UNMUTE") {
    setMute(strings === "MUTE");
  } else if (strings === "NIGHTMODE") {
    enableNightMode();
  } else if (strings === "MORNINGMODE") {
    disableNightMode();
  } else if (strings === "NO" || strings === "NUMBER") {
    Object.keys(clientState.client).forEach((id) => {
      console.log(id);
      stringEmit(String(clientState.client[id].index), true, id);
    });
    // 20230923 sinewave Clientの表示
    clientState.sinewaveClient.forEach((id, index) => {
      console.log(id);
      stringEmit(String(index) + "(sinewave)", true, id);
      //putString(io, String(index), state)
    });
  } else if (strings === "QUANTIZE") {
    if (id !== "all" && clientState.client[id] !== undefined && clientState.client[id].self) {
      quantizeCmd(id);
    } else {
      quantizeCmd();
    }
  } else if (strings === "ROTATE") {
    const switchState = m5State.rotation.relay === "on" ? false : true;
    m5Switch("rotation", switchState);
    m5State.rotation.relay = switchState ? "on" : "off";
  } else if (strings === "SELF") {
    const client = clientState.client[id];
    if (!client) {
      stringEmit("SELF: client is not registered", true, id);
      return;
    }
    client.self = !client.self;
    console.log("SELF: ", client.self);
    stringEmit("SELF " + client.self, true, id);
  } else if (strings === "FACEDETECT") {
    const client = clientState.client[id];
    if (!client) {
      stringEmit("FACEDETECT: client is not registered", true, id);
      return;
    }
    // ナイトモード中は顔認識を強制OFFにする。ONにはできず、保存値も変更しない
    // （解除時に保存済みの設定へ戻せるようにするため）。
    if (isNightModeActive()) {
      client.facedetection = false;
      emitClientSettings(id);
      stringEmit("FACEDETECT false (night mode)", true, id);
      return;
    }
    client.facedetection = !client.facedetection;
    persistFacedetection(client);
    emitClientSettings(id);
    stringEmit("FACEDETECT " + client.facedetection, true, id);
  } else if (strings === "WEBRTC") {
    execWebRtcCommand(id);
  } else if (strings === "SINEWAVE") {
    const frequency = 20 + Math.random() * 19980;
    voiceEmit(frequency + "Hz", id);
    execSinewave(frequency);
    if (id !== "all" && clientState.client[id] !== undefined && clientState.client[id].self) {
      execSinewave(frequency, id);
    } else {
      execSinewave(frequency);
    }
  } else if (Number.isFinite(Number(strings))) {
    console.log("sinewave");
    voiceEmit(strings + "Hz", id);
    // if (clientState.client[id].self) {
    //   sinewaveEmit(Number(strings), io, id);
    // } else {
    execSinewave(Number(strings));
    // }
  } else if (strings === "SOLFEGGIO") {
    const solfeggioArr = [285, 396, 417, 528, 639, 741, 852, 963];
    const frequency =
      solfeggioArr[Math.floor(Math.random() * solfeggioArr.length)];
    execSinewave(frequency);
  } else if (strings === "SWITCH") {
    const switchState = m5State.vibration.relay === "on" ? false : true;
    m5Switch("vibration", switchState);
    m5State.vibration.relay = switchState ? "on" : "off";
    // console.log(switchState);
    // ioState?.io.emit("stringsFromServer", {
    //   strings: "SWITCH " + switchState,
    //   timeout: true,
    // });
    // switchCtrl().then((result) => {
    //   console.log(result);
    // });
  } else if (strings === "TORCH" || strings === "BLINK") {
    // torch command
    if (bpmState[id] === undefined) {
      console.log("TORCH CMD skipped: no bpmState for", id);
      return;
    }
    const flag =
      (strings === "TORCH" &&
        (!bpmState[id].TORCH.flag || bpmState[id].TORCH.type === "BLINK")) ||
      (strings === "BLINK" &&
        (!bpmState[id].TORCH.flag || bpmState[id].TORCH.type === "STEADY"))
        ? true
        : false;
    const torchCommand = {
      flag: flag,
      type: <"STEADY" | "BLINK">(strings === "TORCH" ? "STEADY" : "BLINK"),
      bpm: bpmState[id].bpm,
    };
    bpmState[id].TORCH.flag = torchCommand.flag;
    bpmState[id].TORCH.type = torchCommand.type;
    torchCmdEmit(torchCommand, id);
    // ioState?.io.emit("torchCmdFromServer", torchCommand);
    console.log("TORCH CMD:", torchCommand, "to", id);
  } else if (strings === "TWICE" || strings === "HALF") {
    sinewaveChange(strings);
  }
};
