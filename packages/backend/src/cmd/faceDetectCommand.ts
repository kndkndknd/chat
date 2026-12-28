import { clientState } from "../state";
import { stringEmit } from "../socket/ioEmit";
import { emitClientSettings } from "../clientSetting/clientSettingsEmit";
import { broadcastFaceDetectStreams } from "../stream/faceDetectStreams";
import {
  cleanupFaceDetectResources,
  resetFaceDetectFailures,
} from "../scenario/faceDetectOwnership";

export const setFaceDetection = (id: string, enabled: boolean): void => {
  const client = clientState.client[id];
  if (!client) {
    stringEmit("FACEDETECT: client is not registered", true, id);
    return;
  }
  client.facedetection = enabled;
  if (enabled) {
    resetFaceDetectFailures(id);
  } else {
    // 顔認識OFF時は、この端末の顔認識由来リソースを掃除する。
    cleanupFaceDetectResources(id);
  }
  emitClientSettings(id);
  stringEmit(`FACEDETECT ${client.facedetection}`, true, id);
};

export const toggleFaceDetection = (id: string): void => {
  const client = clientState.client[id];
  if (!client) {
    stringEmit("FACEDETECT: client is not registered", true, id);
    return;
  }
  setFaceDetection(id, !client.facedetection);
};

// ALL FACEDETECT [ON|TRUE|OFF|FALSE]: 全端末の顔認識を開始 / 停止する（トグルではない）。
// 既に同じ状態の端末も含めて設定を再送し、操作時点で全端末を確実に指定状態にする。
export const setAllFaceDetection = (enabled: boolean): void => {
  const clientIds = Object.keys(clientState.client);
  if (clientIds.length === 0) return;
  clientIds.forEach((id) => {
    clientState.client[id].facedetection = enabled;
    if (enabled) {
      resetFaceDetectFailures(id);
    } else {
      // 顔認識OFF時は、この端末の顔認識由来リソースを掃除する。
      cleanupFaceDetectResources(id);
    }
    // バッファ送信は全端末分をまとめて最後に1回だけ行う。
    emitClientSettings(id, { broadcast: false });
    stringEmit(`FACEDETECT ${enabled}`, true, id);
  });
  if (enabled) {
    void broadcastFaceDetectStreams().catch((error) => {
      console.error("faceDetectStreamBuffer broadcast failed:", error);
    });
  }
};
