// PLAYBACK / TIMELAPSE / UPLOAD・RECORD AS で追加された動的ストリーム名。
// 文字列型そのままだが、コマンド入力では isFaceMaskTargetStream で
// トークンとしての形だけを確認し、実在確認は startFaceMaskStream 側で
// streamList と streams:keys を照合して行う。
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
