import { ioState } from "../state/states/ioState";
import { cmdState, clientState } from "../state";
import {
  bpmStreamStateType,
  TorchCommand,
  VideoPlaybackDataType,
  voiceGenderType,
  voskModelType,
} from "../../../../types";
import { videoBufferDataType } from "../media/videoBufferStore";
import { getVoskModelVoiceLang } from "../vosk/voskModels";

export const beatEmit = (option: any, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("beatFromServer", option);
  } else {
    ioState?.io.to(target).emit("beatFromServer", option);
  }
};

export const bpmEmit = (
  bpm: number,
  bar: number,
  target?: string
) => {
  if (target === undefined) {
    ioState?.io?.emit("bpmFromServer", { bpm: bpm, bar: bar });
  } else {
    ioState?.io?.to(target).emit("bpmFromServer", { bpm: bpm, bar: bar });
  }
};

export const chatEmit = (chunk, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("chatFromServer", chunk);
  } else {
    ioState?.io.to(target).emit("chatFromServer", chunk);
  }
};

export const chatReqEmit = (target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("chatReqFromServer");
  } else {
    ioState?.io.to(target).emit("chatReqFromServer");
  }
}

// happy 表情の検出端末に、ローカルで保持している chat 用1チャンクの再生を指示する。
export const playFaceDetectChatEmit = (target?: string) => {
  if (target === undefined) {
    ioState?.io?.emit("playFaceDetectChatFromServer");
  } else {
    ioState?.io?.to(target).emit("playFaceDetectChatFromServer");
  }
};

// fearful / surprised 表情の検出端末に、選択されたストリームの保存バッファ再生を指示する。
export const playFaceDetectStreamEmit = (source: string, target?: string) => {
  const data = { source };
  if (target === undefined) {
    ioState?.io?.emit("playFaceDetectStreamFromServer", data);
  } else {
    ioState?.io?.to(target).emit("playFaceDetectStreamFromServer", data);
  }
};

// 顔認識ON時に全端末へ各ストリームの1バッファを送る。受信側は保存だけ行う。
export const faceDetectStreamBufferEmit = (data: unknown) => {
  ioState?.io?.emit("faceDetectStreamBufferFromServer", data);
};

export const clientSettingEmit = (payload: { facedetection: boolean; hanged: boolean }, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("clientSettingsFromServer", payload);
  } else {
    ioState?.io.to(target).emit("clientSettingsFromServer", payload);
  }
};

export const cmdEmit = (
  idArr: Array<string>,
  cmd: {
    cmd: string;
    value?: number;
    flag?: boolean;
    fade?: number;
    portament?: number;
    gain?: number;
    solo?: boolean;
    silent?: boolean;
  }
) => {
  console.log('idArr', idArr);
  idArr.forEach((id) => {
    ioState?.io.to(id).emit("cmdFromServer", cmd);
    // console.log(id);
    // if (
    //   clientState.client[id] !== undefined &&
    //   clientState.client[id].urlPathName.includes("pi") &&
    //   arduinoState.connected
    // ) {
    //   let timeout = cmd.cmd === "CLICK" || cmd.cmd === "STOP" ? 100 : 500;
    //   const result = switchOneshot(timeout);
    //   console.log("putCmd: switchOneshot", result);
    // }
  });
}

export const emitChangeBPM = (bpm: number, targetArr: string[], sourceArr: string[]) => {
  if(ioState?.io) {
    for (const target of targetArr) {
      ioState.io.to(target).emit("bpmFromServer", { bpm: bpm, source: sourceArr });
    }
  }
};

export const emojiEmit = (state: boolean, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("emojiFromServer", {
      state: state,
      text: "Emoji " + state,
    });
  } else {
    ioState?.io.to(target).emit("emojiFromServer", {
      state: state,
      text: "Emoji " + state,
    });
  }
};

export const erasePrintEmit = (target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("erasePrintFromServer");
  } else {
    ioState?.io.to(target).emit("erasePrintFromServer");
  }
};

// TILEモード: 投影先クライアントにタイルの消去を通知する。
export const tileClearEmit = (target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("tileClearFromServer");
  } else {
    ioState?.io.to(target).emit("tileClearFromServer");
  }
};

export const loopToggleEmit = (stream: string, target: string) => {
  if (target === undefined) {
    ioState?.io.emit("loopToggleFromServer", { stream, target });
  } else {
    ioState?.io.to(target).emit("loopToggleFromServer", { stream, target });
  }
}

// STOP 時の LOOP 解除。トグルではなく明示的な解除として送る。
export const loopClearEmit = (stream: string, target: string) => {
  ioState?.io.to(target).emit("loopClearFromServer", { stream, target });
}

export const mediaRecReqEmit = (data?: {container: string; mimeType: string; blob: ArrayBuffer }, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("mediaRecReqFromServer", data);
  } else {
    ioState?.io.to(target).emit("mediaRecReqFromServer", data);
  }
};

export const muteReqEmit = (flag: boolean, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("muteReqFromServer", { flag });
  } else {
    ioState?.io.to(target).emit("muteReqFromServer", { flag });
  }
};

export const noiseCancelEmit = (bool: boolean, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("noiseCancelFromServer", { bool });
  } else {
    ioState?.io.to(target).emit("noiseCancelFromServer", { bool });
  }
};

// PLAYVIDEOBUFFER: バックエンドが保持した録画を対象クライアントへ送り返す。
// フロントは mediaRecFromServer 受信時に playRecording で再生する。
export const videoBufferEmit = (
  data: videoBufferDataType,
  target?: string,
) => {
  if (target === undefined) {
    ioState?.io.emit("mediaRecFromServer", data);
  } else {
    ioState?.io.to(target).emit("mediaRecFromServer", data);
  }
};

export const quantizeEmit = (
  quantizeObj: { [client: string]: bpmStreamStateType },
) => {
  console.log("emitQuantize", quantizeObj);
  for (const client in quantizeObj) {
    ioState?.io.to(client).emit("quantizeFromServer", quantizeObj[client]);
  }
};


export const recordReqEmit = (data: {source: string; timeout: number; index?: number; textPrint?: boolean}, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("recordReqFromServer", data);
  } else {
    ioState?.io.to(target).emit("recordReqFromServer", data);
  }
};

export const relayOfferEmit = (to: string, offer: RTCSessionDescriptionInit, fromId: string) => {
  ioState?.io.to(to).emit("relayOfferFromServer", { from: fromId, offer });
};

export const relayReceiverJoinedEmit = (receiverId: string, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("relayReceiverJoinedFromServer", { receiverId });
  } else {
    ioState?.io.to(target).emit("relayReceiverJoinedFromServer", { receiverId });
  }
};

export const relayRoomFullEmit = (target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("relayRoomFullFromServer");
  } else {
    ioState?.io.to(target).emit("relayRoomFullFromServer");
  }
};


export const relayAnswerEmit = (
  to: string,
  answer: RTCSessionDescriptionInit,
  fromId: string
): void => {
  ioState?.io.to(to).emit("relayAnswerFromServer", { from: fromId, answer });
};

export const relayIceEmit = (
  to: string,
  candidate: RTCIceCandidateInit,
  fromId: string
): void => {
  ioState?.io.to(to).emit("relayIceFromServer", { from: fromId, candidate });
};

export const relaySenderGoneEmit = (target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("relaySenderGoneFromServer");
  } else {
    ioState?.io.to(target).emit("relaySenderGoneFromServer");
  }
};

export const relayReceiverLeftEmit = (receiverId: string, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("relayReceiverLeftFromServer", { receiverId });
  } else {
    ioState?.io.to(target).emit("relayReceiverLeftFromServer", { receiverId });
  }
};

export const stopEmit = (data: {fadeOutVal: number, target: string, group?: string}) => {
  // console.log("stopEmit", data);
  if (data.target === "ALL") {
    ioState?.io.emit("stopFromServer", {
      fadeOutVal: data.fadeOutVal,
    });
  } else {
    ioState?.io.to(data.target).emit("stopFromServer", {
      fadeOutVal: data.fadeOutVal,
    });
  }
};

export const streamEmit = (stream: any, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("streamFromServer", stream);
  } else {
    ioState?.io.to(target).emit("streamFromServer", stream);
  }
};

export const stringEmit = (
  strings: string,
  timeout?: boolean,
  target?: string,
  option?: { align?: "left" }
) => {
  console.log('stringEmit', strings);
  if (timeout === undefined) timeout = true;
  const payload = {
    strings: strings,
    timeout: timeout,
    ...(option?.align === "left" ? { align: "left" as const } : {}),
  };
  if (target === undefined) {
    console.log("target is undefined", strings);
    ioState?.io.emit("stringsFromServer", payload);
  } else {
    ioState?.io.to(target).emit("stringsFromServer", payload);
  }
};

// STT の文字起こし結果。既定は全クライアントへ配信する。
export const sttEmit = (
  data: { text: string; from?: string; t?: number },
  target?: string,
) => {
  if (target === undefined) {
    ioState?.io?.emit("sttFromServer", data);
  } else {
    ioState?.io?.to(target).emit("sttFromServer", data);
  }
};

// STT の有効状態・bridge 接続状態をクライアントへ通知する。
export const sttStatusEmit = (
  data: { enabled: boolean; bridgeConnected: boolean },
  target?: string,
) => {
  if (target === undefined) {
    ioState?.io?.emit("sttStatusFromServer", data);
  } else {
    ioState?.io?.to(target).emit("sttStatusFromServer", data);
  }
};

export const timelapseEmit = (cmd: string, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("timelapseFromServer", { cmd: cmd });
  } else {
    ioState?.io.to(target).emit("timelapseFromServer", { cmd: cmd });
  }
};

export const torchCmdEmit = (cmd: TorchCommand, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("torchCmdFromServer", cmd);
  } else {
    ioState?.io.to(target).emit("torchCmdFromServer", cmd);
  }
};

type VideoChatEmitTile = {
  tile?: boolean;
  key?: string;
  position?: { top: number; left: number; width: number; height: number };
};

type VideoChatEmitClip = {
  container: "webm" | "ogg";
  mimeType: string;
  blob: ArrayBuffer;
  from?: string;
  createdAt?: number;
};

export const videoChatRequestEmit = (
  target: string,
  data: {
    sessionId: string;
    length: number;
    // VIDEOCHAT の設定済み最大録画長 (ms)。フロントの再試行上限に使う。
    maxLength: number;
    clip?: VideoChatEmitClip;
    // clip 再生時の再生サンプルレート (Hz)。SAMPLERATE コマンドの VIDEOCHAT 値。
    sampleRate?: number;
    // false の場合はクリップ再生のみ行い、録画・アップロードはしない。
    record?: boolean;
  } & VideoChatEmitTile,
) => {
  ioState?.io.to(target).emit("videoChatRequestFromServer", data);
};

// PROJECT モード時の映像のみ再生（TILE または全画面）を依頼する。録画は行わない。
export const videoChatMirrorEmit = (
  target: string,
  data: {
    sessionId: string;
    clip: VideoChatEmitClip;
    sampleRate?: number;
  } & VideoChatEmitTile,
) => {
  ioState?.io.to(target).emit("videoChatMirrorFromServer", data);
};

export const videoChatStopEmit = (target?: string) => {
  if (target === undefined) {
    ioState?.io?.emit("videoChatStopFromServer");
  } else {
    ioState?.io?.to(target).emit("videoChatStopFromServer");
  }
};

// Tab5 向け VIDEOCHAT ブリッジ (MJPEG + PCM)。
// clip がある場合は再生用データ、length/maxLength は録画要求を表す。
export const videoChatTab5Emit = (
  target: string,
  data: {
    sessionId: string;
    length?: number;
    maxLength?: number;
    record?: boolean;
    sampleRate?: number;
    fps?: number;
    frames?: ArrayBuffer;
    audio?: ArrayBuffer;
  },
) => {
  ioState?.io?.to(target).emit("videoChatTab5FromServer", data);
};

// VIDEORECORD: 各クライアントへ録画ループの開始を依頼する。
export const videoRecordRequestEmit = (
  target: string,
  data: {
    sessionId: string;
    totalChunks: number;
    minMs: number;
    maxMs: number;
  },
) => {
  ioState?.io?.to(target).emit("videoRecordRequestFromServer", data);
};

export const videoRecordStopEmit = (target?: string) => {
  if (target === undefined) {
    ioState?.io?.emit("videoRecordStopFromServer");
  } else {
    ioState?.io?.to(target).emit("videoRecordStopFromServer");
  }
};

// VIDEOPLAYBACK: メイン再生（音声あり・終了通知あり）を依頼する。
export const videoPlaybackEmit = (
  target: string,
  data: VideoPlaybackDataType,
) => {
  ioState?.io?.to(target).emit("videoPlaybackFromServer", data);
};

// VIDEOPLAYBACK: PROJECT モード時の映像のみミラー再生を依頼する。
export const videoPlaybackMirrorEmit = (
  target: string,
  data: VideoPlaybackDataType,
) => {
  ioState?.io?.to(target).emit("videoPlaybackMirrorFromServer", data);
};

export const videoPlaybackStopEmit = (target?: string) => {
  if (target === undefined) {
    ioState?.io?.emit("videoPlaybackStopFromServer", {});
  } else {
    ioState?.io?.to(target).emit("videoPlaybackStopFromServer", {});
  }
};

export const voskCallEmit = (target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("voskCallFromServer");
  } else {
    ioState?.io.to(target).emit("voskCallFromServer");
  }
};

export const wholeCmdEmit = (option: any, target?: string) => {
  if (target === undefined) {
    ioState?.io.emit("wholeCmdFromServer", option);
  } else {
    ioState?.io.to(target).emit("wholeCmdFromServer", option);
  }
};

// VOICE モードのクライアントに読み上げテキストを送る。
// target がクライアント ID の場合はその端末だけ、all/ALL/scenario/未指定は
// VOICE モードの全クライアントに送る。
export const voiceEmit = (text: string, target?: string) => {
  if (text === undefined || text.trim() === "") return;
  if (cmdState.VOICE.length === 0) return;

  const broadcast =
    target === undefined ||
    target === "all" ||
    target === "ALL" ||
    target === "scenario";
  const targets = broadcast
    ? cmdState.VOICE
    : cmdState.VOICE.filter((id) => id === target);

  targets.forEach((id) => {
    ioState?.io?.to(id)?.emit("voiceFromServer", {
      text,
      lang: cmdState.voiceLang,
      gender: cmdState.voiceGender,
    });
  });
};

// VOICE の男声/女声設定を全クライアント（/vosk を含む）へ通知する。
export const voiceGenderEmit = (gender: voiceGenderType, target?: string) => {
  if (target === undefined) {
    ioState?.io?.emit("voiceGenderFromServer", { gender });
  } else {
    ioState?.io?.to(target)?.emit("voiceGenderFromServer", { gender });
  }
};

// VOSK モデル切り替え時に /vosk の読み上げ言語も同期する。
export const voskModelEmit = (model: voskModelType, target?: string) => {
  const data = { model, voiceLang: getVoskModelVoiceLang(model) };
  if (target === undefined) {
    ioState?.io?.emit("voskModelFromServer", data);
  } else {
    ioState?.io?.to(target)?.emit("voskModelFromServer", data);
  }
};

// /vosk の母音・子音寄り加工（TIMBRE）の ON/OFF を同期する。
export const voskTimbreEmit = (enabled: boolean, target?: string) => {
  const data = { enabled };
  if (target === undefined) {
    ioState?.io?.emit("voskTimbreFromServer", data);
  } else {
    ioState?.io?.to(target)?.emit("voskTimbreFromServer", data);
  }
};
