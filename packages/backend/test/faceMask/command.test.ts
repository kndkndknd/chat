import { afterEach, describe, expect, test, vi } from "vitest";

const { stringEmitMock, startFaceMaskStreamMock } = vi.hoisted(() => ({
  stringEmitMock: vi.fn(),
  startFaceMaskStreamMock: vi.fn(),
}));

vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: stringEmitMock,
}));
vi.mock("../../src/faceMask/playback", () => ({
  startFaceMaskStream: startFaceMaskStreamMock,
}));

import {
  handleFaceMaskCommand,
  isPlaybackCommandBlocked,
  isStreamCommandBlocked,
  isTimelapseCommandBlocked,
} from "../../src/faceMask/command";
import { setFaceMaskRunning } from "../../src/faceMask/state";

afterEach(() => {
  setFaceMaskRunning(false);
  vi.clearAllMocks();
});

describe("handleFaceMaskCommand", () => {
  test("FACEMASK PLAYBACK でPLAYBACKジョブを開始する", () => {
    handleFaceMaskCommand(["FACEMASK", "PLAYBACK"], "c1");

    expect(startFaceMaskStreamMock).toHaveBeenCalledWith("PLAYBACK", "c1");
    expect(stringEmitMock).not.toHaveBeenCalled();
  });

  test("FACEMASK TIMELAPSE でTIMELAPSEジョブを開始する", () => {
    handleFaceMaskCommand(["FACEMASK", "TIMELAPSE"], "c1");

    expect(startFaceMaskStreamMock).toHaveBeenCalledWith("TIMELAPSE", "c1");
    expect(stringEmitMock).not.toHaveBeenCalled();
  });

  test("FACEMASK <UPLOAD名> で動的ストリームのジョブを開始する", () => {
    handleFaceMaskCommand(["FACEMASK", "MY_UPLOAD"], "c1");

    expect(startFaceMaskStreamMock).toHaveBeenCalledWith("MY_UPLOAD", "c1");
    expect(stringEmitMock).not.toHaveBeenCalled();
  });

  test("引数なし・引数過多は usage を返す", () => {
    handleFaceMaskCommand(["FACEMASK"], "c1");
    handleFaceMaskCommand(["FACEMASK", "PLAYBACK", "extra"], "c1");

    expect(startFaceMaskStreamMock).not.toHaveBeenCalled();
    expect(stringEmitMock).toHaveBeenCalledWith(
      "FACEMASK: usage FACEMASK <stream>",
      true,
      "c1",
    );
    expect(stringEmitMock).toHaveBeenCalledTimes(2);
  });
});

describe("isStreamCommandBlocked", () => {
  test("実行中でなければ何もブロックしない", () => {
    expect(isStreamCommandBlocked(["PLAYBACK"])).toBe(false);
    expect(isStreamCommandBlocked(["TIMELAPSE"])).toBe(false);
  });

  test("PLAYBACK実行中はPLAYBACK系をすべてブロックする", () => {
    setFaceMaskRunning(true, "PLAYBACK");

    expect(isStreamCommandBlocked(["PLAYBACK"])).toBe(true);
    expect(isStreamCommandBlocked(["PLAYBACK", "1"])).toBe(true);
    expect(isStreamCommandBlocked(["ALL", "PLAYBACK"])).toBe(true);
    expect(isStreamCommandBlocked(["PA", "PLAYBACK"])).toBe(true);
    expect(isStreamCommandBlocked(["1", "PLAYBACK"])).toBe(true);
    expect(isStreamCommandBlocked(["1,2", "PLAYBACK"])).toBe(true);
    expect(isStreamCommandBlocked(["1-3", "PLAYBACK"])).toBe(true);
    expect(isStreamCommandBlocked(["PLAYBACK_MASKED"])).toBe(true);
    expect(isStreamCommandBlocked(["ALL", "PLAYBACK_MASKED"])).toBe(true);
    expect(isStreamCommandBlocked(["1", "PLAYBACK_MASKED"])).toBe(true);
    expect(isStreamCommandBlocked(["TIMELAPSE"])).toBe(false);
  });

  test("TIMELAPSE実行中はTIMELAPSE再生をブロックし、録画制御は許可する", () => {
    setFaceMaskRunning(true, "TIMELAPSE");

    expect(isStreamCommandBlocked(["TIMELAPSE"])).toBe(true);
    expect(isStreamCommandBlocked(["TIMELAPSE", ""])).toBe(true);
    expect(isStreamCommandBlocked(["ALL", "TIMELAPSE"])).toBe(true);
    expect(isStreamCommandBlocked(["PA", "TIMELAPSE"])).toBe(true);
    expect(isStreamCommandBlocked(["1", "TIMELAPSE"])).toBe(true);
    expect(isStreamCommandBlocked(["TIMELAPSE", "TRUE"])).toBe(false);
    expect(isStreamCommandBlocked(["TIMELAPSE", "FALSE"])).toBe(false);
    expect(isStreamCommandBlocked(["TIMELAPSE", "ON"])).toBe(false);
    expect(isStreamCommandBlocked(["TIMELAPSE", "GET"])).toBe(false);
    expect(isStreamCommandBlocked(["PLAYBACK"])).toBe(false);
  });

  test("動的ストリーム実行中はそのストリームの再生をブロックする", () => {
    setFaceMaskRunning(true, "MY_UPLOAD");

    expect(isStreamCommandBlocked(["MY_UPLOAD"])).toBe(true);
    expect(isStreamCommandBlocked(["MY_UPLOAD", "ANY"])).toBe(true);
    expect(isStreamCommandBlocked(["ALL", "MY_UPLOAD"])).toBe(true);
    expect(isStreamCommandBlocked(["PA", "MY_UPLOAD"])).toBe(true);
    expect(isStreamCommandBlocked(["1", "MY_UPLOAD"])).toBe(true);
    expect(isStreamCommandBlocked(["PLAYBACK"])).toBe(false);
    expect(isStreamCommandBlocked(["TIMELAPSE"])).toBe(false);
  });

  test("STOP / CLEAR / FACEMASK はブロックしない", () => {
    setFaceMaskRunning(true, "PLAYBACK");

    expect(isStreamCommandBlocked(["STOP", "PLAYBACK"])).toBe(false);
    expect(isStreamCommandBlocked(["CLEAR", "PLAYBACK"])).toBe(false);
    expect(isStreamCommandBlocked(["FACEMASK", "PLAYBACK"])).toBe(false);
    expect(isStreamCommandBlocked(["CHAT"])).toBe(false);
  });
});

describe("後方互換ラッパー", () => {
  test("isPlaybackCommandBlocked はPLAYBACK実行中だけ判定する", () => {
    setFaceMaskRunning(true, "TIMELAPSE");
    expect(isPlaybackCommandBlocked(["PLAYBACK"])).toBe(false);

    setFaceMaskRunning(true, "PLAYBACK");
    expect(isPlaybackCommandBlocked(["PLAYBACK"])).toBe(true);
  });

  test("isTimelapseCommandBlocked はTIMELAPSE実行中だけ判定する", () => {
    setFaceMaskRunning(true, "PLAYBACK");
    expect(isTimelapseCommandBlocked(["TIMELAPSE"])).toBe(false);

    setFaceMaskRunning(true, "TIMELAPSE");
    expect(isTimelapseCommandBlocked(["TIMELAPSE"])).toBe(true);
  });
});
