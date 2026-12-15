import { stringEmit } from "../socket/ioEmit";
import { startFaceMaskStream } from "./playback";
import { getFaceMaskRunningStream } from "./state";
import { toMaskedStreamName } from "./streamName";
import { isFaceMaskTargetStream } from "./types";

const USAGE = "FACEMASK: usage FACEMASK <stream>";

const TIMELAPSE_CONTROL_ARGS = new Set([
  "TRUE",
  "FALSE",
  "ON",
  "OFF",
  "GET",
  "FETCH",
]);

export const handleFaceMaskCommand = (
  args: string[],
  source?: string,
): void => {
  const stream = args[1];
  if (args.length !== 2 || !stream || !isFaceMaskTargetStream(stream)) {
    stringEmit(USAGE, true, source);
    return;
  }
  void startFaceMaskStream(stream, source);
};

/**
 * FACEMASK 実行中に対象ストリームの再生コマンドを無効化するための判定。
 *
 * - PLAYBACK: PLAYBACK / PLAYBACK <n> / ALL PLAYBACK / PA PLAYBACK など
 * - TIMELAPSE: TIMELAPSE / ALL TIMELAPSE / <n> TIMELAPSE など
 *   TIMELAPSE TRUE / FALSE / ON / OFF / GET / FETCH は録画制御なので許可する。
 */
export const isStreamCommandBlocked = (args: string[]): boolean => {
  const stream = getFaceMaskRunningStream();
  if (!stream) return false;

  const first = args[0];
  const second = args[1];
  const maskedStream = toMaskedStreamName(stream);

  if (first === stream) {
    if (stream === "TIMELAPSE") {
      return !TIMELAPSE_CONTROL_ARGS.has(second ?? "");
    }
    return true;
  }

  // マスク済みストリームは元ストリームのデータを読むため、実行中は再生しない。
  if (first === maskedStream) return true;

  if (second !== stream && second !== maskedStream) return false;
  if (first === "ALL" || first === "PA") return true;
  return typeof first === "string" && /^[0-9,\-]+$/.test(first);
};

export const isPlaybackCommandBlocked = (args: string[]): boolean =>
  getFaceMaskRunningStream() === "PLAYBACK" && isStreamCommandBlocked(args);

export const isTimelapseCommandBlocked = (args: string[]): boolean =>
  getFaceMaskRunningStream() === "TIMELAPSE" && isStreamCommandBlocked(args);
