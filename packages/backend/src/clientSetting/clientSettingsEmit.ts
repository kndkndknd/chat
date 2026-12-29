import { clientState } from "../state";
import { clientSettingEmit } from "../socket/ioEmit";
import { broadcastFaceDetectStreams } from "../stream/faceDetectStreams";

export const buildPayload = (id: string) => {
  const c = clientState.client[id];
  if (!c) return null;
  return {
    facedetection: c.facedetection,
    hanged: c.hanged,
  };
};

type EmitClientSettingsOptions = {
  // false のときは呼び出し側で broadcastFaceDetectStreams をまとめて実行する。
  broadcast?: boolean;
};

export const emitClientSettings = (
  id: string,
  options: EmitClientSettingsOptions = {},
): void => {
  const payload = buildPayload(id);
  if (!payload) return;
  clientSettingEmit(payload, id);
  if (payload.facedetection && options.broadcast !== false) {
    // 顔認識ON時に、全端末へ各ストリームの1バッファを送って保存させる。
    void broadcastFaceDetectStreams().catch((error) => {
      console.error("faceDetectStreamBuffer broadcast failed:", error);
    });
  }
};

export const broadcastClientSettings = (): void => {
  Object.keys(clientState.client).forEach((id) => emitClientSettings(id));
};
