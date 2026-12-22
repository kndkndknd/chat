import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  execEnter,
  execStop,
  execStreamPreparation,
  loadScenario,
  execScenario,
  execInit,
  handleFaceMaskCommand,
  isStreamCommandBlocked,
  isFaceMaskRunning,
  toggleProjectMode,
} = vi.hoisted(() => ({
  execEnter: vi.fn(),
  execStop: vi.fn(),
  execStreamPreparation: vi.fn(),
  loadScenario: vi.fn(),
  execScenario: vi.fn(),
  execInit: vi.fn(),
  handleFaceMaskCommand: vi.fn(),
  isStreamCommandBlocked: vi.fn(() => false),
  isFaceMaskRunning: vi.fn(() => false),
  toggleProjectMode: vi.fn(() => true),
}));

vi.mock("../../src/cmd/execEnter", () => ({ execEnter }));
vi.mock("../../src/cmd/execStop", () => ({ execStop }));
vi.mock("../../src/cmd/execStreamPreparation", () => ({ execStreamPreparation }));
vi.mock("../../src/scenario/loadScenario", () => ({ loadScenario }));
vi.mock("../../src/scenario/execScenario", () => ({ execScenario }));
vi.mock("../../src/cmd/execInit", () => ({ execInit }));
vi.mock("../../src/faceMask", () => ({
  handleFaceMaskCommand,
  isStreamCommandBlocked,
}));
vi.mock("../../src/faceMask/state", () => ({ isFaceMaskRunning }));
vi.mock("../../src/project/projectCommand", () => ({ toggleProjectMode }));

import { receiveEnter } from "../../src/cmd/receiveEnter";
import { streamState } from "../../src/state/states/streamState";
import { ioState } from "../../src/state/states/ioState";

describe("receiveEnter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isFaceMaskRunning.mockReturnValue(false);
    isStreamCommandBlocked.mockReturnValue(false);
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

  it("CHAT を execStreamPreparation へ渡す", async () => {
    await receiveEnter("CHAT", "c1");

    expect(execStreamPreparation).toHaveBeenCalledWith("CHAT", "c1");
  });

  it("targetId 指定時は execStreamPreparation へ渡す", async () => {
    await receiveEnter("CHAT", "c1", ["c2"]);

    expect(execStreamPreparation).toHaveBeenCalledWith(
      "CHAT",
      "c1",
      undefined,
      undefined,
      ["c2"],
    );
  });

  it("STOP は execStop に ALL を渡す", async () => {
    await receiveEnter("STOP", "c1");

    expect(execStop).toHaveBeenCalledWith("", "ALL");
  });

  it("INIT は execInit を実行する", async () => {
    await receiveEnter("INIT", "c1");

    expect(execInit).toHaveBeenCalledTimes(1);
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

  it("PROJECT は toggleProjectMode を入力端末 ID 付きで呼ぶ", async () => {
    await receiveEnter("PROJECT", "c1");

    expect(toggleProjectMode).toHaveBeenCalledWith("c1");
    expect(execEnter).not.toHaveBeenCalled();
  });

  it("FACEDETECT を execEnter へ渡す", async () => {
    await receiveEnter("FACEDETECT", "c1");

    expect(execEnter).toHaveBeenCalledWith("FACEDETECT", "c1");
  });

  it("VIDEOCHAT を execEnter へ渡す", async () => {
    await receiveEnter("VIDEOCHAT", "c1");

    expect(execEnter).toHaveBeenCalledWith("VIDEOCHAT", "c1");
  });

  it("FACEMASK 単体は usage 用ハンドラへ渡す", async () => {
    await receiveEnter("FACEMASK", "c1");

    expect(handleFaceMaskCommand).toHaveBeenCalledWith(["FACEMASK"], "c1");
  });

  it("FACEMASK 実行中は対象ストリームの再生を開始しない", async () => {
    isStreamCommandBlocked.mockReturnValue(true);

    await receiveEnter("PLAYBACK", "c1");
    await receiveEnter("PLAYBACK 1", "c1");
    await receiveEnter("ALL PLAYBACK", "c1");
    await receiveEnter("1 PLAYBACK", "c1");
    await receiveEnter("TIMELAPSE", "c1");

    expect(execStreamPreparation).not.toHaveBeenCalled();
  });

  it("FACEMASK 実行中は INIT を実行しない", async () => {
    isFaceMaskRunning.mockReturnValue(true);

    await receiveEnter("INIT", "c1");

    expect(execInit).not.toHaveBeenCalled();
  });
});
