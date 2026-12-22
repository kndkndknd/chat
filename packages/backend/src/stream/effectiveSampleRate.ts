import { sampleRateState } from "../state";
import { randomRateForStream, sampleRateRandomize } from "./sampleRateRandomize";

// 実際にクライアントへ送出する再生サンプル周波数を決める。
// randomrate によるランダム化も反映した後の値を返す。
export const resolveEffectiveSampleRate = (source: string): number => {
  const sampleRate = sampleRateState.sampleRate[source];
  if (!sampleRateState.randomrate?.[source]) {
    return sampleRate;
  }
  if (source === "CHAT") {
    if (sampleRateState.randomratenote?.CHAT) {
      return 11025 + Math.floor(Math.random() * 10) * 11025;
    }
    return sampleRateRandomize("CHAT");
  }
  return randomRateForStream(source);
};
