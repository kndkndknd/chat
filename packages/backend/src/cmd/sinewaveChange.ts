import { cmdEmit } from "../socket/ioEmit";
import { currentState, previousState, cmdState, clientState } from "../state";
import {
  filterClientIdsBySide,
  isClientOnSide,
  routingSideForSineFrequency,
} from "../project/projectMode";

const buildSineCmd = (
  value: number,
  flag: boolean,
  fade: number,
) => ({
  cmd: "SINEWAVE",
  value,
  flag,
  fade,
  portament: cmdState.PORTAMENT,
  gain: cmdState.GAIN.SINEWAVE,
});

export const sinewaveChange = (
  cmdStrings: string,
  options?: {
    value?: number;
    id?: string;
  }
) => {
  if (cmdStrings !== "TWICE" && cmdStrings !== "HALF") return;
  const factor = cmdStrings === "TWICE" ? 2 : 0.5;
  const ids =
    options === undefined || options.id === undefined
      ? Object.keys(currentState.sinewave)
      : [options.id];

  for (const id of ids) {
    const oldFrequency = currentState.sinewave[id];
    if (oldFrequency === undefined) continue;
    const newFrequency = oldFrequency * factor;
    previousState.sinewave[id] = oldFrequency;

    const requiredSide = routingSideForSineFrequency(newFrequency);
    if (
      requiredSide !== undefined &&
      !isClientOnSide(id, requiredSide, clientState.client)
    ) {
      // 220Hz の境界をまたいだ場合など、現在の端末が新しい周波数の側と
      // 一致しないときは旧端末を停止し、許容側へ移設する。
      cmdEmit(
        [id],
        buildSineCmd(oldFrequency, false, cmdState.FADE.OUT),
      );
      delete currentState.sinewave[id];

      const candidates = filterClientIdsBySide(
        clientState.cmdClient.filter(
          (clientId) => clientState.client[clientId] !== undefined,
        ),
        requiredSide,
        clientState.client,
      );
      if (candidates.length === 0) continue;

      const activeIds = new Set(Object.keys(currentState.sinewave));
      const unsounded = candidates.filter((clientId) => !activeIds.has(clientId));
      const pool = unsounded.length > 0 ? unsounded : candidates;
      const target = pool[Math.floor(Math.random() * pool.length)];
      currentState.sinewave[target] = newFrequency;
      cmdEmit([target], buildSineCmd(newFrequency, true, 0));
      continue;
    }

    currentState.sinewave[id] = newFrequency;
    cmdEmit([id], buildSineCmd(newFrequency, true, 0));
  }
};
