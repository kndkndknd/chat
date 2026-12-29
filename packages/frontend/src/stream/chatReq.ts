import { flagState, streamFlagState, audioWorkletState } from "../state";
import { setChatActive } from "../audioWorklet/noiseCancelWorklet";

// CHAT の送信要求が途切れたら NLMS を解除する。CHAT を STOP せずに
// トグルで終了した場合でも、NOISECANCEL が残り続けないようにする。
const CHAT_ACTIVE_TIMEOUT_MS = 10000;
let chatActiveTimer: ReturnType<typeof setTimeout> | null = null;

const refreshChatActive = () => {
  setChatActive(true);
  if (chatActiveTimer !== null) {
    clearTimeout(chatActiveTimer);
  }
  chatActiveTimer = setTimeout(() => {
    chatActiveTimer = null;
    setChatActive(false);
  }, CHAT_ACTIVE_TIMEOUT_MS);
};

export const chatReq = (id: string) => {
  // textPrint("chat req", ctx, cnvs);
  console.log("chat req", id);
  flagState.chatFlag = true;
  if (id !== undefined && id) {
    flagState.socketId = id;
  }
  streamFlagState.CHAT = true;
  audioWorkletState.chat.flag.CHAT = true;
  // CHAT 送信の間だけ NLMS を有効にする。
  refreshChatActive();
};
