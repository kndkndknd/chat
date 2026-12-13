// PLAYBACK / TIMELAPSE / UPLOAD・RECORD AS で追加されたストリーム名。
export type FaceMaskTargetStream = string;

// コマンドの1トークンとして受け付けられるストリーム名か。
// 実際に対象として存在するかは startFaceMaskStream 側で
// streamList / streams:keys を確認する。
export const isFaceMaskTargetStream = (
  value: string,
): value is FaceMaskTargetStream =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 128 &&
  !/\s/.test(value);
