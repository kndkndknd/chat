import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stringEmit: vi.fn(),
  requestResume: vi.fn(),
  requestResumePlayback: vi.fn(),
  sampleRateState: {
    sampleRate: {
      CHAT: 44100,
      PLAYBACK: 44100,
      VIDEOCHAT: 44100,
    } as Record<string, number>,
  },
}));

vi.mock("../../src/state", () => ({
  sampleRateState: mocks.sampleRateState,
}));
vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: mocks.stringEmit,
}));
vi.mock("../../src/media/videoChat", () => ({
  requestResumeVideoChatIfPending: mocks.requestResume,
}));
vi.mock("../../src/media/videoPlayback", () => ({
  requestResumeVideoPlaybackIfPending: mocks.requestResumePlayback,
}));

import { sampleRateChange } from "../../src/parameterChange/sampleRateChange";

describe("sampleRateChange", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sampleRateState.sampleRate = {
      CHAT: 44100,
      PLAYBACK: 44100,
      VIDEOCHAT: 44100,
    };
  });

  test("全体指定で全ストリームを更新し、VIDEOCHAT の保留再開を要求する", () => {
    sampleRateChange({ value: 88200 });

    expect(mocks.sampleRateState.sampleRate).toEqual({
      CHAT: 88200,
      PLAYBACK: 88200,
      VIDEOCHAT: 88200,
    });
    expect(mocks.requestResume).toHaveBeenCalledTimes(1);
    expect(mocks.requestResumePlayback).toHaveBeenCalledTimes(1);
  });

  test("VIDEOCHAT 個別指定でも更新し、保留再開を要求する", () => {
    sampleRateChange({ value: 8000, property: "VIDEOCHAT" });

    expect(mocks.sampleRateState.sampleRate).toEqual({
      CHAT: 44100,
      PLAYBACK: 44100,
      VIDEOCHAT: 8000,
    });
    expect(mocks.requestResume).toHaveBeenCalledTimes(1);
  });

  test("範囲外はエラー表示のみで状態を変えず、再開も要求しない", () => {
    sampleRateChange({ value: 100, property: "VIDEOCHAT" });

    expect(mocks.sampleRateState.sampleRate.VIDEOCHAT).toBe(44100);
    expect(mocks.stringEmit).toHaveBeenCalledWith("out of range");
    expect(mocks.requestResume).not.toHaveBeenCalled();
    expect(mocks.requestResumePlayback).not.toHaveBeenCalled();
  });
});
