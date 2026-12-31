import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cmdEmit: vi.fn(),
  stringEmit: vi.fn(),
  tileClearEmit: vi.fn(),
  clearTiles: vi.fn(),
  requestResume: vi.fn(),
  requestResumePlayback: vi.fn(),
  clientState: {
    client: {} as Record<string, { projection?: boolean }>,
    cmdClient: [] as string[],
  },
  currentState: {
    cmd: { BASS: [] as string[] },
  },
  cmdState: {
    FADE: { IN: 0.1, OUT: 5 },
    GAIN: { BASS: 1.5 },
  },
}));

vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
  currentState: mocks.currentState,
  cmdState: mocks.cmdState,
}));
vi.mock("../../src/socket/ioEmit", () => ({
  cmdEmit: mocks.cmdEmit,
  stringEmit: mocks.stringEmit,
  tileClearEmit: mocks.tileClearEmit,
}));
vi.mock("../../src/clientSetting/tileLayout", () => ({
  clearTiles: mocks.clearTiles,
}));
vi.mock("../../src/media/videoChat", () => ({
  requestResumeVideoChatIfPending: mocks.requestResume,
}));
vi.mock("../../src/media/videoPlayback", () => ({
  requestResumeVideoPlaybackIfPending: mocks.requestResumePlayback,
}));

import {
  handleProjectClientDisconnect,
  toggleProjectMode,
} from "../../src/project/projectCommand";
import { isProjectMode, setProjectMode } from "../../src/project/projectMode";

describe("projectCommand", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setProjectMode(false);
    mocks.clientState.client = {
      p1: { projection: true },
      p2: { projection: true },
      n1: { projection: false },
    };
    mocks.clientState.cmdClient = ["p1", "p2", "n1"];
    mocks.currentState.cmd.BASS = [];
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  afterEach(() => {
    setProjectMode(false);
    vi.restoreAllMocks();
  });

  test("/project が無い場合は入力端末だけに no project を返しモードに入らない", () => {
    mocks.clientState.client = { n1: { projection: false } };
    mocks.clientState.cmdClient = ["n1"];

    const result = toggleProjectMode("n1");

    expect(result).toBe(false);
    expect(isProjectMode()).toBe(false);
    expect(mocks.stringEmit).toHaveBeenCalledWith("no project", true, "n1");
  });

  test("PROJECT 再実行でトグルし、OFF 時は project 端末の TILE を消去する", () => {
    expect(toggleProjectMode("n1")).toBe(true);
    expect(isProjectMode()).toBe(true);
    expect(mocks.stringEmit).toHaveBeenLastCalledWith(
      "PROJECT: ON",
      true,
      "n1",
    );

    expect(toggleProjectMode("n1")).toBe(false);
    expect(isProjectMode()).toBe(false);
    expect(mocks.clearTiles).toHaveBeenCalledTimes(1);
    expect(mocks.tileClearEmit).toHaveBeenCalledWith("p1");
    expect(mocks.tileClearEmit).toHaveBeenCalledWith("p2");
    expect(mocks.stringEmit).toHaveBeenLastCalledWith(
      "PROJECT: OFF",
      true,
      "n1",
    );
  });

  test("モード ON 時に非 project で鳴っている BASS を project 側へ移設する", () => {
    mocks.currentState.cmd.BASS = ["n1"];

    toggleProjectMode("n1");

    expect(mocks.cmdEmit).toHaveBeenCalledWith(["n1"], {
      cmd: "BASS",
      flag: false,
      fade: 5,
      gain: 1.5,
    });
    expect(mocks.cmdEmit).toHaveBeenCalledWith(["p1"], {
      cmd: "BASS",
      flag: true,
      fade: 0.1,
      gain: 1.5,
    });
    expect(mocks.currentState.cmd.BASS).toEqual(["p1"]);
  });

  test("project 端末で既に鳴っている BASS は移設しない", () => {
    mocks.currentState.cmd.BASS = ["p1"];

    toggleProjectMode("n1");

    expect(mocks.cmdEmit).not.toHaveBeenCalled();
    expect(mocks.currentState.cmd.BASS).toEqual(["p1"]);
  });

  test("PROJECT 切替と最後の project 端末切断で VIDEOCHAT の保留再開を要求する", () => {
    toggleProjectMode("n1");
    expect(mocks.requestResume).toHaveBeenCalledTimes(1);
    expect(mocks.requestResumePlayback).toHaveBeenCalledTimes(1);

    mocks.requestResume.mockClear();
    mocks.requestResumePlayback.mockClear();
    toggleProjectMode("n1");
    expect(mocks.requestResume).toHaveBeenCalledTimes(1);
    expect(mocks.requestResumePlayback).toHaveBeenCalledTimes(1);

    mocks.requestResume.mockClear();
    mocks.requestResumePlayback.mockClear();
    toggleProjectMode("n1");
    expect(mocks.requestResume).toHaveBeenCalledTimes(1);
    expect(mocks.requestResumePlayback).toHaveBeenCalledTimes(1);

    mocks.requestResume.mockClear();
    mocks.requestResumePlayback.mockClear();
    delete mocks.clientState.client.p1;
    handleProjectClientDisconnect();
    expect(mocks.requestResume).not.toHaveBeenCalled();
    expect(mocks.requestResumePlayback).not.toHaveBeenCalled();

    delete mocks.clientState.client.p2;
    handleProjectClientDisconnect();
    expect(mocks.requestResume).toHaveBeenCalledTimes(1);
    expect(mocks.requestResumePlayback).toHaveBeenCalledTimes(1);
  });

  test("最後の project 端末切断で自動 OFF、別の project が残る場合は維持", () => {
    toggleProjectMode("n1");
    delete mocks.clientState.client.p1;

    handleProjectClientDisconnect();
    expect(isProjectMode()).toBe(true);

    delete mocks.clientState.client.p2;
    handleProjectClientDisconnect();
    expect(isProjectMode()).toBe(false);
    expect(mocks.clearTiles).toHaveBeenCalled();
  });
});
