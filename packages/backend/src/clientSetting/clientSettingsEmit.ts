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

export const emitClientSettings = (id: string): void => {
  const payload = buildPayload(id);
  if (!payload) return;
  clientSettingEmit(payload, id);
  if (payload.facedetection) {
    // 顔認識ON時に、全端末へ各ストリームの1バッファを送って保存させる。
    void broadcastFaceDetectStreams().catch((error) => {
      console.error("faceDetectStreamBuffer broadcast failed:", error);
    });
  }
};

export const broadcastClientSettings = (): void => {
  Object.keys(clientState.client).forEach((id) => emitClientSettings(id));
};
