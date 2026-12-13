// FACEMASK PLAYBACK の実行中フラグ。
// 永続化しない。実行中にサーバーが再起動した場合はジョブも失われる。
let running = false;

export const isFaceMaskRunning = (): boolean => running;

export const setFaceMaskRunning = (value: boolean): void => {
  running = value;
};
