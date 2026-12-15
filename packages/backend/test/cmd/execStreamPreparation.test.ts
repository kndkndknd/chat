import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const {
  execStreamMock,
  chatPreparationMock,
  recordEmitMock,
  voiceEmitMock,
} = vi.hoisted(() => ({
  execStreamMock: vi.fn(),
  chatPreparationMock: vi.fn(),
  recordEmitMock: vi.fn(),
  voiceEmitMock: vi.fn(),
}));

vi.mock("../../src/stream/chatPreparation", () => ({
  chatPreparation: chatPreparationMock,
}));
vi.mock("../../src/stream/recordEmit", () => ({
  recordEmit: recordEmitMock,
}));
vi.mock("../../src/socket/ioEmit", () => ({
  voiceEmit: voiceEmitMock,
}));
vi.mock("../../src/stream/execStream", () => ({
  execStream: execStreamMock,
}));
vi.mock("../../src/data", () => ({
  streamList: ["PLAYBACK", "TIMELAPSE", "EMPTY"],
}));
vi.mock("../../src/state", () => ({
  clientState: {
    client: {
      c1: { stream: true },
      c2: { stream: true },
      noStream: { stream: false },
    },
  },
  streamState: {
    target: {} as Record<string, string[]>,
  },
}));

import { execStreamPreparation } from "../../src/cmd/execStreamPreparation";
import { streamState } from "../../src/state";
import {
  clearPlaybackFilter,
  getPlaybackFilter,
} from "../../src/stream/playbackFilter";
import { setFaceMaskRunning } from "../../src/faceMask/state";

describe("execStreamPreparation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setFaceMaskRunning(false);
    streamState.target = {};
    clearPlaybackFilter();
  });

  afterEach(() => {
    setFaceMaskRunning(false);
  });

  test("forcedTarget を target 配列と execStream の宛先に反映する", async () => {
    await execStreamPreparation(
      "PLAYBACK",
      "requester",
      3,
      "from",
      undefined,
      "c1",
    );

    expect(streamState.target.PLAYBACK).toEqual(["c1"]);
    expect(execStreamMock).toHaveBeenCalledWith(
      "PLAYBACK",
      "from",
      undefined,
      3,
      "c1",
      undefined,
    );
    expect(getPlaybackFilter()).toEqual({ kind: "recordIndex", index: 3 });
  });

  test("targetId が1件なら自動的に強制宛先にする", async () => {
    await execStreamPreparation(
      "PLAYBACK",
      "requester",
      undefined,
      undefined,
      ["c2"],
    );

    expect(streamState.target.PLAYBACK).toEqual(["c2"]);
    expect(execStreamMock).toHaveBeenCalledWith(
      "PLAYBACK",
      undefined,
      undefined,
      undefined,
      "c2",
      undefined,
    );
    expect(getPlaybackFilter()).toBeNull();
  });

  test("target 未指定なら stream client を target 配列へ追加する", async () => {
    await execStreamPreparation("PLAYBACK", "requester");

    expect(streamState.target.PLAYBACK).toEqual(["c1", "c2"]);
    expect(execStreamMock).toHaveBeenCalledWith(
      "PLAYBACK",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    );
    expect(getPlaybackFilter()).toBeNull();
  });

  test("FACEMASK 実行中は対象ストリームの準備をしない", async () => {
    setFaceMaskRunning(true, "TIMELAPSE");

    await execStreamPreparation("TIMELAPSE", "requester");
    expect(execStreamMock).not.toHaveBeenCalled();

    await execStreamPreparation("TIMELAPSE_MASKED", "requester");
    expect(execStreamMock).not.toHaveBeenCalled();

    // 対象外の PLAYBACK は通常どおり準備できる。
    await execStreamPreparation("PLAYBACK", "requester");
    expect(execStreamMock).toHaveBeenCalledTimes(1);
  });

  test("recorderIndex をフィルタに記録して execStream へ渡す", async () => {
    await execStreamPreparation(
      "PLAYBACK",
      "requester",
      undefined,
      undefined,
      undefined,
      "c1",
      2,
    );

    expect(getPlaybackFilter()).toEqual({ kind: "recorderIndex", index: 2 });
    expect(execStreamMock).toHaveBeenCalledWith(
      "PLAYBACK",
      undefined,
      undefined,
      undefined,
      "c1",
      2,
    );
  });
});
