import { clientState } from "../state";
import { sttState } from "../state/states/sttState";
import { stringEmit } from "../socket/ioEmit";
import { setSttEnabled } from "../stt/handlers";

export type WhisperArg = "toggle" | "on" | "off" | "invalid";

export const parseWhisperArg = (arg?: string): WhisperArg => {
  const value = arg?.trim().toUpperCase();
  if (value === undefined || value === "") return "toggle";
  if (["ON", "TRUE", "1", "ENABLE"].includes(value)) return "on";
  if (["OFF", "FALSE", "0", "DISABLE"].includes(value)) return "off";
  return "invalid";
};

const resolveTargets = (targetIds?: string[]): string[] => {
  if (targetIds === undefined) {
    return Object.keys(clientState.client);
  }
  return targetIds.filter(
    (id): id is string => id !== undefined && clientState.client[id] !== undefined,
  );
};

/**
 * WHISPER コマンド。
 *
 * 引数なし: 全端末のトグル（NOISECANCEL と同じく、1台でも OFF なら全員 ON、
 * 全員 ON なら全員 OFF）。番号指定時は対象端末ごとに反転する。
 * ON / OFF 引数: 対象端末を指定状態へ揃える。
 */
export const whisperCommand = (
  args: string[] = [],
  targetIds?: string[],
  source?: string,
): void => {
  const mode = parseWhisperArg(args[0]);
  if (mode === "invalid") {
    if (source !== undefined) {
      stringEmit(`WHISPER: invalid argument ${args[0]}`, true, source);
    }
    return;
  }

  const ids = resolveTargets(targetIds);
  if (ids.length === 0) return;

  if (mode === "on" || mode === "off") {
    const enabled = mode === "on";
    for (const id of ids) {
      setSttEnabled(id, enabled);
    }
    return;
  }

  if (targetIds === undefined) {
    const enabled = !ids.every((id) => sttState.enabledClients.has(id));
    for (const id of ids) {
      setSttEnabled(id, enabled);
    }
    return;
  }

  for (const id of ids) {
    setSttEnabled(id, !sttState.enabledClients.has(id));
  }
};
