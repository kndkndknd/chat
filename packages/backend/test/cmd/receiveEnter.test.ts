import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { execEnter, execStopCommand, execStreamPreparation, loadScenario, execScenario } =
  vi.hoisted(() => ({
    execEnter: vi.fn(),
    execStopCommand: vi.fn(),
    execStreamPreparation: vi.fn(),
    loadScenario: vi.fn(),
    execScenario: vi.fn(),
  }));

vi.mock("../../src/cmd/execEnter", () => ({ execEnter }));
vi.mock("../../src/cmd/execStop", () => ({ execStopCommand }));
vi.mock("../../src/cmd/execStreamPreparation", () => ({ execStreamPreparation }));
vi.mock("../../src/scenario/loadScenario", () => ({ loadScenario }));
vi.mock("../../src/scenario/execScenario", () => ({ execScenario }));

import { receiveEnter } from "../../src/cmd/receiveEnter";
import { streamState } from "../../src/state/states/streamState";
import { ioState } from "../../src/state/states/ioState";

describe("receiveEnter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    streamState.floating = false;
    loadScenario.mockResolvedValue({ timetable: {} });
    ioState.io = {
      emit: vi.fn(),
      to: vi.fn(() => ({ emit: vi.fn() })),
    } as any;
  });

  afterEach(() => {
    ioState.io = null;
  });

  it("SOLFEGGIO を execEnter へ渡す", async () => {
    await receiveEnter("SOLFEGGIO", "all");

    expect(execEnter).toHaveBeenCalledWith("SOLFEGGIO", "all");
  });

  it("FACEDETECT を execEnter へ渡す", async () => {
    await receiveEnter("FACEDETECT", "c1");

    expect(execEnter).toHaveBeenCalledWith("FACEDETECT", "c1");
  });

  it("WEBRTC を execEnter へ渡す", async () => {
    await receiveEnter("WEBRTC", "c1");

    expect(execEnter).toHaveBeenCalledWith("WEBRTC", "c1");
  });

  it("NIGHTMODE / MORNINGMODE を execEnter へ渡す", async () => {
    await receiveEnter("NIGHTMODE", "c1");
    expect(execEnter).toHaveBeenCalledWith("NIGHTMODE", "c1");

    await receiveEnter("MORNINGMODE", "c1");
    expect(execEnter).toHaveBeenCalledWith("MORNINGMODE", "c1");
  });

  it("CHAT を execStreamPreparation へ渡す", async () => {
    await receiveEnter("CHAT", "c1");

    expect(execStreamPreparation).toHaveBeenCalledWith("CHAT", "c1");
  });

  it("STOP は execStopCommand に ALL を渡す", async () => {
    await receiveEnter("STOP", "c1");

    expect(execStopCommand).toHaveBeenCalledWith("", "ALL");
  });

  it("START はシナリオを読み込んで実行する", async () => {
    await receiveEnter("START", "c1");

    expect(loadScenario).toHaveBeenCalledWith();
    expect(execScenario).toHaveBeenCalledWith({ timetable: {} });
  });

  it("FLOATING はフラグを反転する", async () => {
    await receiveEnter("FLOATING", "c1");
    expect(streamState.floating).toBe(true);

    await receiveEnter("FLOATING", "c1");
    expect(streamState.floating).toBe(false);
  });
});
