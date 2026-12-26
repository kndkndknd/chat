import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sinewave: vi.fn(),
  whitenoise: vi.fn(),
  feedback: vi.fn(),
  bass: vi.fn(),
  click: vi.fn(),
  simulate: vi.fn(),
  metronome: vi.fn(),
  textPrint: vi.fn(),
  erasePrint: vi.fn(),
  videoBuffer: vi.fn(),
  requestVideoBuffer: vi.fn(),
  stopCmd: vi.fn(),
  flagState: { recLatency: false, emoji: false },
}));

vi.mock("../../src/webaudio", () => ({
  sinewave: mocks.sinewave,
  whitenoise: mocks.whitenoise,
  feedback: mocks.feedback,
  bass: mocks.bass,
  click: mocks.click,
  simulate: mocks.simulate,
  metronome: mocks.metronome,
}));
vi.mock("../../src/canvasEvent", () => ({
  textPrint: mocks.textPrint,
  erasePrint: mocks.erasePrint,
}));
vi.mock("../../src/state", () => ({ flagState: mocks.flagState }));
vi.mock("../../src/mediaRecorder", () => ({
  videoBuffer: mocks.videoBuffer,
  requestVideoBuffer: mocks.requestVideoBuffer,
}));
vi.mock("../../src/cmd/stopCmd", () => ({ stopCmd: mocks.stopCmd }));

import { cmdFromServer } from "../../src/cmd/cmdFromServer";

const baseCmd = {
  property: "",
  value: 440,
  flag: false,
  fade: 2,
  portament: 0.1,
  gain: 0.2,
};

describe("cmdFromServer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test.each([
    ["WHITENOISE", "whitenoise" as const],
    ["SINEWAVE", "sinewave" as const],
    ["FEEDBACK", "feedback" as const],
    ["BASS", "bass" as const],
  ])("silent の停止では %s の表示を出さず画面だけ消去する", (cmdName, sound) => {
    cmdFromServer({ ...baseCmd, cmd: cmdName, silent: true });

    expect(mocks.erasePrint).toHaveBeenCalledTimes(1);
    expect(mocks.textPrint).not.toHaveBeenCalled();
    expect(mocks[sound]).toHaveBeenCalledTimes(1);
  });

  test("silent でない停止では従来どおり STOP 表示を出す", () => {
    cmdFromServer({ ...baseCmd, cmd: "SINEWAVE" });

    expect(mocks.erasePrint).toHaveBeenCalledTimes(1);
    expect(mocks.textPrint).toHaveBeenCalledWith("STOP SINEWAVE", {
      timeout: true,
      timeoutDuration: 500,
    });
    expect(mocks.sinewave).toHaveBeenCalledWith(false, 440, 2, 0.1, 0.2);
  });

  test("silent の開始コマンドでも表示は出さない", () => {
    cmdFromServer({ ...baseCmd, cmd: "WHITENOISE", flag: true, silent: true });

    expect(mocks.erasePrint).toHaveBeenCalledTimes(1);
    expect(mocks.textPrint).not.toHaveBeenCalled();
    expect(mocks.whitenoise).toHaveBeenCalledWith(true, 2, 0.2);
  });
});
