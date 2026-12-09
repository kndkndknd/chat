import { beforeEach, describe, expect, test } from "vitest";
import {
  audioWorkletState,
  contextState,
  flagState,
  gainState,
  loopChunk,
  metronomeState,
  streamFlagState,
  streamState,
} from "../../src/state";
import { stopCmd } from "../../src/cmd/stopCmd";

describe("stopCmd", () => {
  beforeEach(() => {
    // /nosound の制御端末のように Web Audio を初期化していない状態。
    contextState.audioContext = null;
    gainState.bassGain = null;
    gainState.feedbackGain = null;
    gainState.whitenoiseGain = null;
    gainState.oscGain = null;
    gainState.simulateGain = null;
    metronomeState.intervalId = null;

    flagState.simulate = true;
    streamFlagState.CHAT = true;
    audioWorkletState.chat.flag.CHAT = true;
    streamState.loop.CHAT = ["c1"];
    loopChunk.CHAT = {
      audio: new Float32Array(1),
      sampleRate: 44100,
      glitch: false,
      bufferSize: 1,
    };
  });

  test("Web Audio 初期化前でも例外にならず、状態をリセットする", () => {
    expect(() => stopCmd(0.1)).not.toThrow();

    expect(flagState.simulate).toBe(false);
    expect(streamFlagState.CHAT).toBe(false);
    expect(audioWorkletState.chat.flag.CHAT).toBe(false);
    expect(streamState.loop.CHAT).toEqual([]);
    expect(loopChunk.CHAT).toBeNull();
  });
});
