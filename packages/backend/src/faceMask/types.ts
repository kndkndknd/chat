export type FaceMaskTargetStream = "PLAYBACK" | "TIMELAPSE";

export const FACE_MASK_TARGET_STREAMS: readonly FaceMaskTargetStream[] = [
  "PLAYBACK",
  "TIMELAPSE",
];

export const isFaceMaskTargetStream = (
  value: string,
): value is FaceMaskTargetStream =>
  (FACE_MASK_TARGET_STREAMS as readonly string[]).includes(value);
