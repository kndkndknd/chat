const VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 640, max: 640 },
  height: { ideal: 360, max: 360 },
  frameRate: { ideal: 20, max: 20 },
};

const isFacingModeUnavailableError = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return (
    name === "OverconstrainedError" ||
    name === "ConstraintNotSatisfiedError" ||
    name === "NotFoundError"
  );
};

/**
 * 背面カメラ (facingMode: environment) がある端末では背面を選び、
 * 背面カメラを持たない端末では従来どおり facingMode を指定せずに取得する。
 */
export const getUserMediaWithEnvironmentFallback = async (
  audio: MediaTrackConstraints,
  mediaDevices: Pick<MediaDevices, "getUserMedia"> = navigator.mediaDevices,
): Promise<MediaStream> => {
  try {
    return await mediaDevices.getUserMedia({
      video: {
        ...VIDEO_CONSTRAINTS,
        facingMode: { exact: "environment" },
      },
      audio,
    });
  } catch (error) {
    if (!isFacingModeUnavailableError(error)) {
      throw error;
    }
    return await mediaDevices.getUserMedia({
      video: { ...VIDEO_CONSTRAINTS },
      audio,
    });
  }
};
