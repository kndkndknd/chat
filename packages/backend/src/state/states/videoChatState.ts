import { videoChatStateType } from "../../../../../types";
import { createPersistedState } from "../../redis/stateRedis";

// VIDEOCHAT の1クリップあたりのランダム録画長 (ms)。
// 既定は 300〜1000ms。VIDEOCHAT <min>-<max> (秒) で変更でき、INIT でこの値に戻る。
export const videoChatState = createPersistedState<videoChatStateType>(
  "videoChatState",
  {
    lengthRange: { minMs: 300, maxMs: 1000 },
    inIndices: [],
    outIndices: [],
  },
);
