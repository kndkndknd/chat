import { beforeEach, describe, expect, it, vi } from "vitest";
import { contextState, flagState, gainState } from "../src/state";
import {
  onNightModeChange,
  setNightModeAudio,
} from "../src/nightAudio";

describe("nightAudio", () => {
  let setTargetAtTime: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setTargetAtTime = vi.fn();
    gainState.nightModeGain = {
      gain: { setTargetAtTime },
    } as unknown as GainNode;
    contextState.audioContext = { currentTime: 1.5 } as AudioContext;
    flagState.nightMode = false;
  });

  it("有効化時に nightModeGain を 0 にし、状態とリスナーへ通知する", () => {
    const listener = vi.fn();
    const unsubscribe = onNightModeChange(listener);

    setNightModeAudio(true);

    expect(flagState.nightMode).toBe(true);
    expect(setTargetAtTime).toHaveBeenCalledWith(0, 1.5, 0);
    expect(listener).toHaveBeenCalledWith(true);

    unsubscribe();
  });

  it("解除時に nightModeGain を 1 に戻す", () => {
    const listener = vi.fn();
    const unsubscribe = onNightModeChange(listener);

    setNightModeAudio(false);

    expect(flagState.nightMode).toBe(false);
    expect(setTargetAtTime).toHaveBeenCalledWith(1, 1.5, 0);
    expect(listener).toHaveBeenCalledWith(false);

    unsubscribe();
  });

  it("音声初期化前でも状態とリスナーは更新する", () => {
    gainState.nightModeGain = null;
    contextState.audioContext = null;
    const listener = vi.fn();
    const unsubscribe = onNightModeChange(listener);

    expect(() => setNightModeAudio(true)).not.toThrow();
    expect(flagState.nightMode).toBe(true);
    expect(listener).toHaveBeenCalledWith(true);
    expect(setTargetAtTime).not.toHaveBeenCalled();

    unsubscribe();
  });
});
