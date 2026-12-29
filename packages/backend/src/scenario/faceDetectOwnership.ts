import { cmdState, currentState, previousState } from "../state";
import { cmdEmit } from "../socket/ioEmit";
import { clearLoop } from "../stream/loop/clearLoop";
import { clearPlaybackFilter } from "../stream/playbackFilter";

type OwnedCommand = "WHITENOISE" | "FEEDBACK";

type ClientOwnership = {
  commands: Map<string, string>; // cmd -> targetId
  sinewave?: { targetId: string; frequency: number };
  streams: Set<string>;
};

const ownerships = new Map<string, ClientOwnership>();
const streamOwners = new Map<string, Set<string>>();
const consecutiveFailures = new Map<string, number>();

const getOrCreateOwnership = (clientId: string): ClientOwnership => {
  let ownership = ownerships.get(clientId);
  if (!ownership) {
    ownership = { commands: new Map(), streams: new Set() };
    ownerships.set(clientId, ownership);
  }
  return ownership;
};

export const ownFaceDetectCommand = (
  clientId: string,
  cmd: OwnedCommand,
  targetId: string,
): void => {
  getOrCreateOwnership(clientId).commands.set(cmd, targetId);
};

export const ownFaceDetectSinewave = (
  clientId: string,
  targetId: string,
  frequency: number,
): void => {
  getOrCreateOwnership(clientId).sinewave = { targetId, frequency };
};

export const ownFaceDetectStream = (
  clientId: string,
  source: string,
): void => {
  getOrCreateOwnership(clientId).streams.add(source);
  let owners = streamOwners.get(source);
  if (!owners) {
    owners = new Set();
    streamOwners.set(source, owners);
  }
  owners.add(clientId);
};

export const isFaceDetectOwnedStream = (source: string): boolean =>
  (streamOwners.get(source)?.size ?? 0) > 0;

export const releaseFaceDetectCommand = (
  cmd: string,
  targetId: string,
): void => {
  for (const ownership of ownerships.values()) {
    if (ownership.commands.get(cmd) === targetId) {
      ownership.commands.delete(cmd);
    }
  }
};

export const releaseFaceDetectSinewave = (targetId: string): void => {
  for (const ownership of ownerships.values()) {
    if (ownership.sinewave?.targetId === targetId) {
      ownership.sinewave = undefined;
    }
  }
};

const pruneOwnership = (clientId: string, ownership: ClientOwnership): void => {
  if (
    ownership.commands.size === 0 &&
    !ownership.sinewave &&
    ownership.streams.size === 0
  ) {
    ownerships.delete(clientId);
  }
};

// 部分STOP用。指定端末を対象にしているコマンド・サイン波の所有権だけ解除する。
// ストリームは execStop が全停止するため releaseAllFaceDetectStreams を使う。
export const releaseFaceDetectTarget = (targetId: string): void => {
  for (const [clientId, ownership] of [...ownerships]) {
    for (const [cmd, target] of [...ownership.commands]) {
      if (target === targetId) {
        ownership.commands.delete(cmd);
      }
    }
    if (ownership.sinewave?.targetId === targetId) {
      ownership.sinewave = undefined;
    }
    pruneOwnership(clientId, ownership);
  }
};

export const releaseFaceDetectStream = (source: string): void => {
  const owners = streamOwners.get(source);
  if (!owners) return;
  for (const clientId of owners) {
    ownerships.get(clientId)?.streams.delete(source);
  }
  streamOwners.delete(source);
};

export const releaseAllFaceDetectStreams = (): void => {
  for (const source of [...streamOwners.keys()]) {
    releaseFaceDetectStream(source);
  }
};

export const releaseAllFaceDetectOwnership = (): void => {
  ownerships.clear();
  streamOwners.clear();
};

export const resetFaceDetectFailures = (clientId: string): void => {
  consecutiveFailures.set(clientId, 0);
};

const stopOwnedCommand = (cmd: string, targetId: string): void => {
  const active = currentState.cmd[cmd];
  if (!Array.isArray(active) || !active.includes(targetId)) return;

  previousState.cmd[cmd] = [...active];
  currentState.cmd[cmd] = active.filter((id) => id !== targetId);
  // 顔認識由来の自動停止は画面の停止表示・読み上げを出さない。
  // silent を受けたフロントは表示テキストだけ消去する。
  cmdEmit([targetId], {
    cmd,
    flag: false,
    fade: cmdState.FADE.OUT,
    gain: cmdState.GAIN[cmd],
    silent: true,
  });
};

const stopOwnedSinewave = (targetId: string, frequency: number): void => {
  const active = currentState.sinewave[targetId];
  if (active === undefined || active !== frequency) return;

  previousState.sinewave[targetId] = active;
  delete currentState.sinewave[targetId];
  cmdEmit([targetId], {
    cmd: "SINEWAVE",
    value: frequency,
    flag: false,
    fade: cmdState.FADE.OUT,
    portament: cmdState.PORTAMENT,
    gain: cmdState.GAIN.SINEWAVE,
    silent: true,
  });
};

const stopOwnedStream = (source: string): void => {
  if (!currentState.stream[source]) return;

  previousState.stream[source] = currentState.stream[source];
  currentState.stream[source] = false;
  clearLoop(source);
  if (source === "PLAYBACK") {
    clearPlaybackFilter();
  }
};

const stopOwnedResources = (clientId: string): void => {
  const ownership = ownerships.get(clientId);
  if (!ownership) return;
  ownerships.delete(clientId);

  for (const [cmd, targetId] of ownership.commands) {
    stopOwnedCommand(cmd, targetId);
  }
  if (ownership.sinewave) {
    stopOwnedSinewave(
      ownership.sinewave.targetId,
      ownership.sinewave.frequency,
    );
  }
  for (const source of ownership.streams) {
    const owners = streamOwners.get(source);
    if (owners) {
      owners.delete(clientId);
      if (owners.size > 0) continue;
      streamOwners.delete(source);
    }
    stopOwnedStream(source);
  }
};

// 顔検出の1周期結果を受け取り、2回連続で顔を検出しなかった場合に
// その端末の顔認識由来リソースだけを停止する。
export const receiveFaceDetectStatus = (
  clientId: string,
  detected: boolean,
): void => {
  if (detected) {
    consecutiveFailures.set(clientId, 0);
    return;
  }

  const next = (consecutiveFailures.get(clientId) ?? 0) + 1;
  consecutiveFailures.set(clientId, next);
  if (next >= 2) {
    stopOwnedResources(clientId);
  }
};

// FACEDETECT OFF 時などに、その端末の顔認識由来リソースをすべて掃除する。
export const cleanupFaceDetectResources = (clientId: string): void => {
  consecutiveFailures.delete(clientId);
  stopOwnedResources(clientId);
};
