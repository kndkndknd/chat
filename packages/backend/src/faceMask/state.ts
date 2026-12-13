import type { FaceMaskTargetStream } from "./types";

// FACEMASK 実行中の対象ストリーム。
// 永続化しない。実行中にサーバーが再起動した場合はジョブも失われる。
let runningStream: FaceMaskTargetStream | null = null;

export const isFaceMaskRunning = (): boolean => runningStream !== null;

export const getFaceMaskRunningStream = (): FaceMaskTargetStream | null =>
  runningStream;

/**
 * 実行中フラグを設定する。
 * 既存の呼び出し（stream指定なし）は PLAYBACK として扱う。
 */
export const setFaceMaskRunning = (
  value: boolean,
  stream: FaceMaskTargetStream = "PLAYBACK",
): void => {
  runningStream = value ? stream : null;
};
