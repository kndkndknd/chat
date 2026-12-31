import { clientState, cmdState, currentState } from "../state";
import { cmdEmit, stringEmit, tileClearEmit } from "../socket/ioEmit";
import { clearTiles } from "../clientSetting/tileLayout";
import { requestResumeVideoChatIfPending } from "../media/videoChat";
import { requestResumeVideoPlaybackIfPending } from "../media/videoPlayback";
import {
  filterClientIdsBySide,
  isProjectClient,
  isProjectMode,
  setProjectMode,
} from "./projectMode";

export const getProjectClientIds = (): string[] =>
  Object.keys(clientState.client).filter((id) =>
    isProjectClient(clientState.client[id]),
  );

const clearProjectTiles = (projectIds: string[]): void => {
  clearTiles();
  for (const id of projectIds) {
    tileClearEmit(id);
  }
};

// 既に非 project 端末で鳴っている BASS を停止し、project 側へ移設する。
const migrateBassToProject = (): void => {
  const activeBassTargets = (currentState.cmd.BASS ?? []).filter(
    (id) => clientState.client[id] !== undefined,
  );
  const wrongTargets = activeBassTargets.filter(
    (id) => !isProjectClient(clientState.client[id]),
  );
  if (wrongTargets.length === 0) return;

  for (const id of wrongTargets) {
    cmdEmit([id], {
      cmd: "BASS",
      flag: false,
      fade: cmdState.FADE.OUT,
      gain: cmdState.GAIN.BASS,
    });
  }

  const remaining = activeBassTargets.filter((id) => !wrongTargets.includes(id));
  currentState.cmd.BASS = remaining;
  if (remaining.length > 0) return;

  const candidates = filterClientIdsBySide(
    clientState.cmdClient,
    "project",
    clientState.client,
  );
  if (candidates.length === 0) return;

  const target = candidates[Math.floor(Math.random() * candidates.length)];
  currentState.cmd.BASS = [target];
  cmdEmit([target], {
    cmd: "BASS",
    flag: true,
    fade: cmdState.FADE.IN,
    gain: cmdState.GAIN.BASS,
  });
};

export const toggleProjectMode = (sourceId: string): boolean => {
  if (isProjectMode()) {
    const projectIds = getProjectClientIds();
    setProjectMode(false);
    clearProjectTiles(projectIds);
    stringEmit("PROJECT: OFF", true, sourceId);
    // 振り分け側が無く保留になった VIDEOCHAT クリップがあれば再開する。
    requestResumeVideoChatIfPending();
    requestResumeVideoPlaybackIfPending();
    return false;
  }

  const projectIds = getProjectClientIds();
  if (projectIds.length === 0) {
    stringEmit("no project", true, sourceId);
    return false;
  }

  setProjectMode(true);
  migrateBassToProject();
  stringEmit("PROJECT: ON", true, sourceId);
  requestResumeVideoChatIfPending();
  requestResumeVideoPlaybackIfPending();
  return true;
};

// 最後の /project クライアントが切断したらプロジェクトモードを自動終了する。
export const handleProjectClientDisconnect = (): void => {
  if (!isProjectMode()) return;
  if (getProjectClientIds().length > 0) return;
  setProjectMode(false);
  clearTiles();
  requestResumeVideoChatIfPending();
  requestResumeVideoPlaybackIfPending();
};
