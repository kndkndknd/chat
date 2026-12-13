import { afterEach, describe, expect, test, vi } from "vitest";

const { stringEmitMock, startFaceMaskPlaybackMock } = vi.hoisted(() => ({
  stringEmitMock: vi.fn(),
  startFaceMaskPlaybackMock: vi.fn(),
}));

vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: stringEmitMock,
}));
vi.mock("../../src/faceMask/playback", () => ({
  startFaceMaskPlayback: startFaceMaskPlaybackMock,
}));

import {
  handleFaceMaskCommand,
  isPlaybackCommandBlocked,
} from "../../src/faceMask/command";
import { setFaceMaskRunning } from "../../src/faceMask/state";

afterEach(() => {
  setFaceMaskRunning(false);
  vi.clearAllMocks();
});

describe("handleFaceMaskCommand", () => {
  test("FACEMASK PLAYBACK でジョブを開始する", () => {
    handleFaceMaskCommand(["FACEMASK", "PLAYBACK"], "c1");

    expect(startFaceMaskPlaybackMock).toHaveBeenCalledWith("c1");
    expect(stringEmitMock).not.toHaveBeenCalled();
  });

  test("引数なし・不正な対象は usage を返す", () => {
    handleFaceMaskCommand(["FACEMASK"], "c1");
    handleFaceMaskCommand(["FACEMASK", "TIMELAPSE"], "c1");

    expect(startFaceMaskPlaybackMock).not.toHaveBeenCalled();
    expect(stringEmitMock).toHaveBeenCalledWith(
      "FACEMASK: usage FACEMASK PLAYBACK",
      true,
      "c1",
    );
    expect(stringEmitMock).toHaveBeenCalledTimes(2);
  });
});

describe("isPlaybackCommandBlocked", () => {
  test("実行中でなければ何もブロックしない", () => {
    expect(isPlaybackCommandBlocked(["PLAYBACK"])).toBe(false);
    expect(isPlaybackCommandBlocked(["ALL", "PLAYBACK"])).toBe(false);
  });

  test("実行中は PLAYBACK 系をすべてブロックする", () => {
    setFaceMaskRunning(true);

    expect(isPlaybackCommandBlocked(["PLAYBACK"])).toBe(true);
    expect(isPlaybackCommandBlocked(["PLAYBACK", "1"])).toBe(true);
    expect(isPlaybackCommandBlocked(["ALL", "PLAYBACK"])).toBe(true);
    expect(isPlaybackCommandBlocked(["PA", "PLAYBACK"])).toBe(true);
    expect(isPlaybackCommandBlocked(["1", "PLAYBACK"])).toBe(true);
    expect(isPlaybackCommandBlocked(["1,2", "PLAYBACK"])).toBe(true);
    expect(isPlaybackCommandBlocked(["1-3", "PLAYBACK"])).toBe(true);
  });

  test("STOP / CLEAR / FACEMASK はブロックしない", () => {
    setFaceMaskRunning(true);

    expect(isPlaybackCommandBlocked(["STOP", "PLAYBACK"])).toBe(false);
    expect(isPlaybackCommandBlocked(["CLEAR", "PLAYBACK"])).toBe(false);
    expect(isPlaybackCommandBlocked(["FACEMASK", "PLAYBACK"])).toBe(false);
    expect(isPlaybackCommandBlocked(["CHAT"])).toBe(false);
  });
});
