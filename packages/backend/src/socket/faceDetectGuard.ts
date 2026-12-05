// faceDetectFromClient の送信元チェックとレート制限。
// WebSocket ハンドラから切り離してテストできるようにする。
export const FACE_DETECT_MIN_INTERVAL_MS = 1000;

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
