import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cmdEmit: vi.fn(),
  notTargetEmit: vi.fn(),
  pickupCmdTarget: vi.fn<() => string[]>(() => []),
  clientState: {
    client: {} as Record<string, any>,
    cmdClient: [] as string[],
  },
  cmdState: {
    GAIN: { METRONOME: 0.9 },
  },
  bpmState: {} as Record<string, any>,
  currentState: {
    cmd: { METRONOME: [] as string[] },
  },
}));

vi.mock("../../src/socket/ioEmit", () => ({
  cmdEmit: mocks.cmdEmit,
}));
vi.mock("../../src/cmd/notTargetEmit", () => ({
  notTargetEmit: mocks.notTargetEmit,
}));
vi.mock("../../src/cmd/pickupCmdTarget", () => ({
  pickupCmdTarget: mocks.pickupCmdTarget,
}));
vi.mock("../../src/data", () => ({
  streamList: ["PLAYBACK", "TIMELAPSE", "EMPTY"],
}));
vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
  cmdState: mocks.cmdState,
  bpmState: mocks.bpmState,
  currentState: mocks.currentState,
}));

import { metronomeEmit } from "../../src/cmd/metronomeEmit";

const bpmEntry = () => ({
  bpm: 120,
  stream: {},
  METRONOME: { beat: 4, flag: false },
  MODULATION: { beat: 4, flag: false },
  TORCH: { type: "STEADY", flag: false, beat: 4 },
});

describe("metronomeEmit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clientState.client = {
      nosound: { stream: false, urlPathName: "/nosound" },
      normal: { stream: true, urlPathName: "/1" },
    };
    mocks.clientState.cmdClient = [];
    mocks.bpmState.normal = bpmEntry();
    mocks.currentState.cmd.METRONOME = [];
  });

  test("bpmState を持たない制御端末を選ばず、音声端末へ送る", () => {
    metronomeEmit();

    expect(mocks.cmdEmit).toHaveBeenCalledTimes(1);
    const [targets, cmd] = mocks.cmdEmit.mock.calls[0];
    expect(targets).toEqual(["normal"]);
    expect(cmd).toMatchObject({ cmd: "METRONOME", flag: true });
    expect(mocks.currentState.cmd.METRONOME).toEqual(["normal"]);
  });

  test("pickupCmdTarget が bpmState を持たない端末を返しても採用しない", () => {
    mocks.pickupCmdTarget.mockReturnValue(["nosound"]);

    metronomeEmit();

    const [targets] = mocks.cmdEmit.mock.calls[0];
    expect(targets).toEqual(["normal"]);
  });

  test("bpmState を持つ端末がいなければ何も送らない", () => {
    delete mocks.bpmState.normal;
    mocks.clientState.client = {
      nosound: { stream: false, urlPathName: "/nosound" },
    };

    metronomeEmit();

    expect(mocks.cmdEmit).not.toHaveBeenCalled();
    expect(mocks.currentState.cmd.METRONOME).toEqual([]);
  });
});
