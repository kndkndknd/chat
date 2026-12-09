import { createPersistedState } from "../../redis/stateRedis";

// 顔認識シナリオが CHAT / PLAYBACK の randomrate を有効化したことを示す
// ストリームごとの所有権マーカー。
// 再起動時に true のまま残っていたら、シナリオ由来の randomrate を戻す。
export const faceDetectRandomRateState = createPersistedState<{
  CHAT: boolean;
  PLAYBACK: boolean;
}>("faceDetectRandomRate", { CHAT: false, PLAYBACK: false });
