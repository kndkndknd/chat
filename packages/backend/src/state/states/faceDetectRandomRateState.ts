import { createPersistedState } from "../../redis/stateRedis";

// 顔認識シナリオが CHAT の randomrate を有効化したことを示す所有権マーカー。
// 再起動時に true のまま残っていたら、シナリオ由来の randomrate を戻す。
export const faceDetectRandomRateState = createPersistedState<{ CHAT: boolean }>(
  "faceDetectRandomRate",
  { CHAT: false },
);
