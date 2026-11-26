import { clientStateType } from "../../../../../types";
import { createPersistedState } from "../../redis/stateRedis";

export const clientState: clientStateType = {
  client: {},
  arduinoClient: {},
  cmdClient: [],
  streamClient: [],
  sinewaveClient: [],
  paCmdClient: [],
  paStreamClient: [],
  // clientState 自体は in-memory だが、FACEDETECT の状態だけは Redis に保存する。
  faceDetectCommand: createPersistedState<Record<string, boolean>>(
    "faceDetectCommand",
    {},
  ),
};
