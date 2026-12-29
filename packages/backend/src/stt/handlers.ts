import { clientState } from "../state/states/clientState";
import { ioState } from "../state/states/ioState";
import { sttState } from "../state/states/sttState";
import { sttEmit, sttStatusEmit, stringEmit } from "../socket/ioEmit";
import type {
  ConnectData,
  SttAudioData,
  SttResultData,
  SttToggleData,
} from "../socket/validateMessage";
import { loadSttConfig, type SttConfig } from "./config";

export const STT_BRIDGE_PATH = "/stt";
export const STT_BRIDGE_CLIENT_MODE = "sttBridge";

export const isSttBridgeConnect = (
  data: ConnectData,
): boolean =>
  data.clientMode === STT_BRIDGE_CLIENT_MODE &&
  data.urlPathName === STT_BRIDGE_PATH;

const notifyClientStatus = (clientId: string): void => {
  sttStatusEmit(
    {
      enabled: sttState.enabledClients.has(clientId),
      bridgeConnected: sttState.bridgeClientId !== null,
    },
    clientId,
  );
};

const notifyAllClientStatuses = (): void => {
  for (const clientId of Object.keys(clientState.client)) {
    notifyClientStatus(clientId);
  }
};

/**
 * bridge 接続を登録する。認証に失敗した場合は false を返す。
 * bridge は通常クライアントとして clientState へは登録しない。
 */
export const registerSttBridge = (
  data: ConnectData,
  id: string,
  config: SttConfig = loadSttConfig(),
): boolean => {
  if (config.bridgeToken && data.sttToken !== config.bridgeToken) {
    return false;
  }
  sttState.bridgeClientId = id;
  console.log("stt bridge connected:", id);
  notifyAllClientStatuses();
  return true;
};

/** 通常クライアントの接続完了時に既定状態を適用する。 */
export const handleSttClientConnect = (
  id: string,
  config: SttConfig = loadSttConfig(),
): void => {
  if (config.enabledDefault) {
    sttState.enabledClients.add(id);
  }
  notifyClientStatus(id);
};

/** クライアント単位の STT ON/OFF を設定し、状態を通知する。 */
export const setSttEnabled = (clientId: string, enabled: boolean): boolean => {
  if (!clientState.client[clientId]) {
    return false;
  }
  if (enabled) {
    sttState.enabledClients.add(clientId);
  } else {
    sttState.enabledClients.delete(clientId);
  }
  notifyClientStatus(clientId);
  return true;
};

/** クライアント単位の STT ON/OFF。未登録クライアントは拒否する。 */
export const handleSttToggle = (
  id: string,
  data: SttToggleData,
): boolean => {
  if (!setSttEnabled(id, data.enabled)) {
    // 未登録クライアントからの操作を拒否し、フロントの表示を OFF に戻す。
    notifyClientStatus(id);
    return false;
  }
  return true;
};

/**
 * クライアントの音声チャンクを bridge へ転送する。
 * backend はバッファを持たない。STT 有効かつ bridge 接続中のみ転送する。
 */
export const handleSttAudio = (id: string, data: SttAudioData): boolean => {
  if (!sttState.enabledClients.has(id)) return false;
  if (!clientState.client[id]) return false;
  const bridgeId = sttState.bridgeClientId;
  if (!bridgeId) return false;
  ioState.io?.to(bridgeId).emit("sttAudioFromServer", {
    clientId: id,
    audio: data.audio,
    sampleRate: data.sampleRate,
  });
  return true;
};

/**
 * bridge からの文字起こし結果を受け取り、全クライアントへ配信する。
 * 送信元が現在の bridge であり、clientId が登録済みクライアントであることを検証する。
 */
export const handleSttResult = (
  id: string,
  data: SttResultData,
): boolean => {
  if (!sttState.bridgeClientId || id !== sttState.bridgeClientId) {
    return false;
  }
  if (!clientState.client[data.clientId]) {
    return false;
  }
  sttEmit({
    text: data.text,
    from: data.clientId,
    t: data.t ?? Date.now(),
  });
  return true;
};

/** クライアントまたは bridge の切断時処理。 */
export const handleSttDisconnect = (id: string): void => {
  if (sttState.bridgeClientId === id) {
    sttState.bridgeClientId = null;
    const notified = Array.from(sttState.enabledClients);
    sttState.enabledClients.clear();
    for (const clientId of notified) {
      stringEmit("STT: OFF", undefined, clientId);
    }
    console.log("stt bridge disconnected:", id);
    notifyAllClientStatuses();
    return;
  }
  sttState.enabledClients.delete(id);
};
