import { stringEmit } from "../socket/ioEmit";
import { startFaceMaskPlayback } from "./playback";
import { isFaceMaskRunning } from "./state";

const USAGE = "FACEMASK: usage FACEMASK PLAYBACK";

export const handleFaceMaskCommand = (
  args: string[],
  source?: string,
): void => {
  if (args.length !== 2 || args[1] !== "PLAYBACK") {
    stringEmit(USAGE, true, source);
    return;
  }
  void startFaceMaskPlayback(source);
};

/**
 * FACEMASK 実行中に PLAYBACK 系のコマンドを無効化するための判定。
 * 数値ターゲット（1 PLAYBACK / 1,2 PLAYBACK / 1-3 PLAYBACK）、
 * ALL PLAYBACK、PA PLAYBACK を含む。
 */
export const isPlaybackCommandBlocked = (args: string[]): boolean => {
  if (!isFaceMaskRunning()) return false;

  const first = args[0];
  const second = args[1];
  if (first === "PLAYBACK") return true;
  if (second !== "PLAYBACK") return false;
  if (first === "ALL" || first === "PA") return true;
  return typeof first === "string" && /^[0-9,\-]+$/.test(first);
};
