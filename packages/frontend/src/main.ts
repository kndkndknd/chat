import { SocketFacade } from "./socket/SocketFacade";
import { getDeviceId } from "./clientId";
import { isNoSoundPath } from "./nosound";

// /nosound はカメラ・マイクを初期化せず、コマンド入力専用の制御端末として扱う。
const isNoSound = isNoSoundPath(window.location.pathname);

const wsUrl = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws`;
socketState.socket = new SocketFacade(wsUrl);
socketState.socket.on("connected", (data) => {
  socketState.socketId = (data as { id: string }).id;
  // /nosound はカメラなしでも制御端末として先に登録する。
  // 通常端末はユーザー操作で initialize() が完了してから登録する。
  if (flagState.start || isNoSound) {
    socketState.socket.emit("connectFromClient", {
      clientMode:
        window.location.pathname.includes("noStream") ||
        window.location.pathname.includes("nostream")
          ? "noStream"
          : "client",
      urlPathName: window.location.pathname,
      width: window.innerWidth,
      height: window.innerHeight,
      isMobile: flagState.isMobile,
      deviceId: getDeviceId(),
    });
  }
});

import { initialize } from "./initialize";
import { socket } from "./socket";

import {
  flagState,
  socketState,
  streamState,
  voiceState,
} from "./state";

import { textPrint, canvasSizing } from "./canvasEvent";
import { keyDown } from "./textInput";
import { isBlackModeActive, disableBlackMode } from "./blackMode";

import { simulateWorklet } from "./audioWorklet/simulateWorklet";

const ua = navigator.userAgent.toLowerCase();
flagState.isMobile = /iphone|ipad|ipod|android/.test(ua);

voiceState.speechSynthesis = new SpeechSynthesisUtterance();

let stringsClient = "";
let resizeTimer: ReturnType<typeof setTimeout> | null = null;

let eListener = <HTMLElement>document.getElementById("wrapper");
eListener.addEventListener(
  "click",
  () => {
    if (!flagState.start && !isNoSound) {
      initialize(socketState.socket).then(async(stream) => {
        if (stream !== null) {
          streamState.stream = stream;
          await simulateWorklet(stream);
        } else {
          textPrint("not support navigator.mediaDevices.getUserMedia", {
            timeout: true,
            timeoutDuration: 5000,
          });
        }
      });
    }
  },
  false,
);

window.addEventListener("resize", (e) => {
  if (resizeTimer !== null) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    resizeTimer = null;
    canvasSizing(socketState.socket);
  }, 200);
});
canvasSizing();

document.addEventListener("keydown", (e) => {
  // console.log(e);
  // BLACK モード中はなにか文字を入力したら解除する。
  // 解除のためのキーは通常入力として扱わず、そのキーで消えるだけにする。
  // ただし /counter 端末は文字入力による解除を無効にし、BLACK を維持する。
  if (isBlackModeActive()) {
    if (window.location.pathname !== "/counter") {
      disableBlackMode();
    }
    return;
  }
  if (e.key === "Enter" && !flagState.start && !isNoSound) {
    initialize(socketState.socket).then((stream) => {
      if (stream !== null) {
        streamState.stream = stream;

      } else {
        textPrint("not support navigator.mediaDevices.getUserMedia", {
          timeout: true,
          timeoutDuration: 5000,
        });
      }
    });
  } else {
    stringsClient = keyDown(e, stringsClient, socketState.socket);
  }
});

socket();

textPrint(isNoSound ? "control" : "click screen");

//debugOn
