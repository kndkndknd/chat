import { beforeEach, describe, expect, test, vi } from "vitest";

const { sampleRateState, randomRateForStream, sampleRateRandomize } =
  vi.hoisted(() => ({
    sampleRateState: {
      sampleRate: {} as Record<string, number>,
      randomrate: {} as Record<string, boolean>,
      randomratenote: {} as Record<string, boolean>,
    },
    randomRateForStream: vi.fn(() => 12345),
    sampleRateRandomize: vi.fn(() => 67890),
  }));

vi.mock("../../src/state", () => ({ sampleRateState }));
vi.mock("../../src/stream/sampleRateRandomize", () => ({
  randomRateForStream,
  sampleRateRandomize,
}));

import { resolveEffectiveSampleRate } from "../../src/stream/effectiveSampleRate";

describe("resolveEffectiveSampleRate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sampleRateState.sampleRate = {
      CHAT: 44100,
      PLAYBACK: 22050,
      VIDEOCHAT: 44100,
    };
    sampleRateState.randomrate = {
      CHAT: false,
      PLAYBACK: false,
      VIDEOCHAT: false,
    };
    sampleRateState.randomratenote = { CHAT: false };
  });

  test("randomrate OFF は設定値をそのまま返す", () => {
    expect(resolveEffectiveSampleRate("PLAYBACK")).toBe(22050);
    expect(randomRateForStream).not.toHaveBeenCalled();
  });

  test("randomrate ON の非 CHAT は randomRateForStream を使う", () => {
    sampleRateState.randomrate.PLAYBACK = true;
    expect(resolveEffectiveSampleRate("PLAYBACK")).toBe(12345);
    expect(randomRateForStream).toHaveBeenCalledWith("PLAYBACK");
  });

  test("VIDEOCHAT も randomrate ON で randomRateForStream を使う", () => {
    sampleRateState.randomrate.VIDEOCHAT = true;
    expect(resolveEffectiveSampleRate("VIDEOCHAT")).toBe(12345);
    expect(randomRateForStream).toHaveBeenCalledWith("VIDEOCHAT");
  });

  test("CHAT は sampleRateRandomize、note 指定時は 11025 刻み", () => {
    sampleRateState.randomrate.CHAT = true;
    vi.spyOn(Math, "random").mockReturnValue(0);
    expect(resolveEffectiveSampleRate("CHAT")).toBe(67890);
    expect(sampleRateRandomize).toHaveBeenCalledWith("CHAT");

    sampleRateState.randomratenote.CHAT = true;
    expect(resolveEffectiveSampleRate("CHAT")).toBe(11025);
    vi.restoreAllMocks();
  });
});
