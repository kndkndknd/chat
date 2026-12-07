// faceDetectFromClient の送信元チェックとレート制限。
// 顔検出ループ（約300ms間隔）の成功・失敗通知を通すため、最小間隔は
// ループ周期より短くする。WebSocket ハンドラから切り離してテストできるようにする。
export const FACE_DETECT_MIN_INTERVAL_MS = 250;

export type FaceDetectGuardResult =
  | "ok"
  | "unregistered"
  | "disabled"
  | "rateLimited";

export const checkFaceDetectSender = (
  client: { facedetection: boolean } | undefined,
  now: number,
  lastAcceptedAt: number,
): FaceDetectGuardResult => {
  if (!client) return "unregistered";
  if (!client.facedetection) return "disabled";
  if (now - lastAcceptedAt < FACE_DETECT_MIN_INTERVAL_MS) {
    return "rateLimited";
  }
  return "ok";
};
