import { describe, expect, test, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  requestResume: vi.fn(),
  requestResumePlayback: vi.fn(),
}));

vi.mock("../../../src/socket/ioEmit", () => ({
  stringEmit: vi.fn(),
}));

vi.mock("../../../src/media/videoChat", () => ({
  requestResumeVideoChatIfPending: mocks.requestResume,
}));
vi.mock("../../../src/media/videoPlayback", () => ({
  requestResumeVideoPlaybackIfPending: mocks.requestResumePlayback,
}));

vi.mock("../../../src/state", () => ({
  sampleRateState: {
    randomrate: {
      CHAT: true,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
      VIDEOCHAT: false,
    },
    randomratemode: "random",
    randomraterange: {
      CHAT: { min: 4000, max: 132300 },
      PLAYBACK: { min: 4000, max: 132300 },
      TIMELAPSE: { min: 4000, max: 132300 },
      EMPTY: { min: 4000, max: 132300 },
      VIDEOCHAT: { min: 4000, max: 132300 },
    },
    randomratenote: {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
    },
  },
}));

import { splitRandomRate } from "../../../src/cmd/splitSpace/splitRandomRate";
import { stringEmit } from "../../../src/socket/ioEmit";
import { sampleRateState } from "../../../src/state";

describe("splitRandomRate モード切替", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (sampleRateState as any).randomratemode = "random";
    (sampleRateState as any).randomrate = {
      CHAT: true,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
      VIDEOCHAT: false,
    };
  });

  test("RANDOM RATE RANDOM で完全ランダムモードになる", () => {
    splitRandomRate(["RANDOM", "RATE", "RANDOM"]);
    expect((sampleRateState as any).randomratemode).toBe("uniform");
    expect(stringEmit).toHaveBeenCalledWith("SAMPLERATE RANDOM MODE: RANDOM");
  });

  test("RANDOM RATE LOG で対数一様モードに戻る", () => {
    (sampleRateState as any).randomratemode = "uniform";
    splitRandomRate(["RANDOM", "RATE", "LOG"]);
    expect((sampleRateState as any).randomratemode).toBe("random");
    expect(stringEmit).toHaveBeenCalledWith("SAMPLERATE RANDOM MODE: LOG");
  });

  test("RANDOM RATE VIDEOCHAT で VIDEOCHAT のランダム化を切り替える", () => {
    splitRandomRate(["RANDOM", "RATE", "VIDEOCHAT"]);
    expect((sampleRateState as any).randomrate.VIDEOCHAT).toBe(true);
    expect(stringEmit).toHaveBeenCalledWith(
      "SAMPLERATE RANDOM(VIDEOCHAT): true",
    );
    expect(mocks.requestResume).toHaveBeenCalledTimes(1);
    expect(mocks.requestResumePlayback).toHaveBeenCalledTimes(1);
  });
});
