import { projectState } from "../state/states/projectState";

export type ProjectSide = "project" | "normal";

export const SINE_PROJECT_BOUNDARY_HZ = 220;
// 44100Hz を 1 倍速の基準とした 0.3 倍速。
export const STREAM_PROJECT_BOUNDARY_HZ = 13230;

export const isProjectMode = (): boolean => projectState.enabled;

export const setProjectMode = (enabled: boolean): void => {
  projectState.enabled = enabled;
};

// 220Hz 未満は project、220Hz 以上は非 project。
export const sineSideForFrequency = (frequency: number): ProjectSide =>
  frequency < SINE_PROJECT_BOUNDARY_HZ ? "project" : "normal";

// 13230Hz (0.3倍速) 未満は project、13230Hz 以上は非 project。
export const streamSideForSampleRate = (sampleRate: number): ProjectSide =>
  sampleRate < STREAM_PROJECT_BOUNDARY_HZ ? "project" : "normal";

export type ClientProjection = { projection?: boolean };

export const isProjectClient = (
  client: ClientProjection | undefined,
): boolean => client?.projection === true;

export const isClientOnSide = (
  id: string,
  side: ProjectSide,
  clients: Record<string, ClientProjection | undefined>,
): boolean => {
  const client = clients[id];
  if (client === undefined) return false;
  return isProjectClient(client) === (side === "project");
};

export const filterClientIdsBySide = (
  ids: string[],
  side: ProjectSide,
  clients: Record<string, ClientProjection | undefined>,
): string[] => ids.filter((id) => isClientOnSide(id, side, clients));

// プロジェクトモード OFF のときは side 制約なし（undefined）。
export const routingSideForSineFrequency = (
  frequency: number | undefined,
): ProjectSide | undefined => {
  if (!isProjectMode() || frequency === undefined || !Number.isFinite(frequency)) {
    return undefined;
  }
  return sineSideForFrequency(frequency);
};

export const routingSideForSampleRate = (
  sampleRate: number | undefined,
): ProjectSide | undefined => {
  if (!isProjectMode() || sampleRate === undefined || !Number.isFinite(sampleRate)) {
    return undefined;
  }
  return streamSideForSampleRate(sampleRate);
};

// BASS の音階は常に 220Hz 未満のため、プロジェクトモード中は project 側のみ。
export const routingSideForBass = (): ProjectSide | undefined =>
  isProjectMode() ? "project" : undefined;
