import { clientState } from "../state";

/**
 * FACEDETECT コマンドの保存キー。
 * 端末IDがあれば「端末ID + URL パス」で識別する。IP アドレスは NAT や
 * リバースプロキシ配下で複数端末が同じ値になるため、端末IDを優先する。
 * 端末ID未対応のクライアントは従来どおり「IP + URL パス」を使う。
 */
export const faceDetectKey = (
  ipAddress: string,
  urlPathName: string,
  deviceId?: string,
): string =>
  JSON.stringify(
    deviceId
      ? ["device", deviceId, urlPathName ?? ""]
      : [ipAddress ?? "", urlPathName ?? ""],
  );

const readSaved = (key: string): boolean | undefined => {
  const saved = clientState.faceDetectCommand?.[key];
  return typeof saved === "boolean" ? saved : undefined;
};

/**
 * 保存済みの FACEDETECT 状態を返す。未保存なら defaultValue を返す。
 * 端末IDがある場合は、端末ID導入前の IP + パスキーも初回のみ参照して移行する。
 */
export const getPersistedFacedetection = (
  ipAddress: string,
  urlPathName: string,
  defaultValue: boolean,
  deviceId?: string,
): boolean => {
  if (deviceId) {
    const saved = readSaved(faceDetectKey(ipAddress, urlPathName, deviceId));
    if (saved !== undefined) return saved;

    const legacy = readSaved(faceDetectKey(ipAddress, urlPathName));
    if (legacy !== undefined) return legacy;
    return defaultValue;
  }

  return readSaved(faceDetectKey(ipAddress, urlPathName)) ?? defaultValue;
};

/**
 * 現在の facedetection を clientState.faceDetectCommand に保存する。
 * この領域は createPersistedState で Redis に同期される。
 */
export const persistFacedetection = (client: {
  ipAddress: string;
  urlPathName: string;
  deviceId?: string;
  facedetection: boolean;
}): void => {
  if (!clientState.faceDetectCommand) return;
  const key = faceDetectKey(
    client.ipAddress,
    client.urlPathName,
    client.deviceId,
  );
  clientState.faceDetectCommand[key] = client.facedetection;
};
