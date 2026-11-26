import { clientState } from "../state";

/**
 * FACEDETECT コマンドの保存キー。
 * 再接続で WebSocket ID が変わっても同じ端末を引けるよう、
 * IP アドレスと URL パス（/1, /2, /face など）の組で識別する。
 */
export const faceDetectKey = (
  ipAddress: string,
  urlPathName: string,
): string => JSON.stringify([ipAddress ?? "", urlPathName ?? ""]);

/**
 * 保存済みの FACEDETECT 状態を返す。未保存なら defaultValue を返す。
 */
export const getPersistedFacedetection = (
  ipAddress: string,
  urlPathName: string,
  defaultValue: boolean,
): boolean => {
  const key = faceDetectKey(ipAddress, urlPathName);
  const saved = clientState.faceDetectCommand?.[key];
  return saved ?? defaultValue;
};

/**
 * 現在の facedetection を clientState.faceDetectCommand に保存する。
 * この領域は createPersistedState で Redis に同期される。
 */
export const persistFacedetection = (client: {
  ipAddress: string;
  urlPathName: string;
  facedetection: boolean;
}): void => {
  if (!clientState.faceDetectCommand) return;
  const key = faceDetectKey(client.ipAddress, client.urlPathName);
  clientState.faceDetectCommand[key] = client.facedetection;
};
