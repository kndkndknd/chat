import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  initRedis: vi.fn(async () => {}),
  resetAllStates: vi.fn(async () => ["cmdState", "streamState"]),
  getAllKeys: vi.fn(async () => [
    "PLAYBACK",
    "TIMELAPSE",
    "CHAT",
    "INTERNET",
    "UPLOAD1",
  ]),
  restoreStreamListFromKeys: vi.fn(),
  stringEmit: vi.fn(),
  muteReqEmit: vi.fn(),
  erasePrintEmit: vi.fn(),
  broadcastChatRoles: vi.fn(),
  stopAllTorches: vi.fn(),
}));

vi.mock("../../src/cmd/execTorch", () => ({
  stopAllTorches: mocks.stopAllTorches,
}));

vi.mock("../../src/redis/initRedis", () => ({ initRedis: mocks.initRedis }));

vi.mock("../../src/redis/stateRedis", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/redis/stateRedis")>();
  return { ...actual, resetAllStates: mocks.resetAllStates };
});

vi.mock("../../src/redis/streamsRedis", () => ({
  streamsRedis: { getAllKeys: mocks.getAllKeys },
}));

vi.mock("../../src/stream/restoreStreamState", () => ({
  restoreStreamListFromKeys: mocks.restoreStreamListFromKeys,
}));
vi.mock("../../src/stream/chatRole", () => ({
  broadcastChatRoles: mocks.broadcastChatRoles,
}));

vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: mocks.stringEmit,
  muteReqEmit: mocks.muteReqEmit,
  erasePrintEmit: mocks.erasePrintEmit,
}));

import { execInit } from "../../src/cmd/execInit";
import { ioState } from "../../src/state/states/ioState";
import { cmdState } from "../../src/state/states/cmdState";
import { flagState } from "../../src/state/states/flagState";

describe("execInit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ioState.io = null;
  });

  afterEach(() => {
    ioState.io = null;
  });

  it("バッファ削除 → state 初期化 → INIT DONE の順に実行する", async () => {
    const result = await execInit();

    expect(result).toBe(true);
    expect(mocks.initRedis).toHaveBeenCalledTimes(1);
    expect(mocks.resetAllStates).toHaveBeenCalledTimes(1);
    expect(
      mocks.initRedis.mock.invocationCallOrder[0],
    ).toBeLessThan(mocks.resetAllStates.mock.invocationCallOrder[0]);
    expect(
      mocks.resetAllStates.mock.invocationCallOrder[0],
    ).toBeLessThan(mocks.stringEmit.mock.invocationCallOrder[0]);
    expect(mocks.erasePrintEmit).toHaveBeenCalledTimes(1);
    expect(
      mocks.erasePrintEmit.mock.invocationCallOrder[0],
    ).toBeLessThan(mocks.stringEmit.mock.invocationCallOrder[0]);
    expect(mocks.stringEmit).toHaveBeenCalledWith("INIT DONE", true);
  });

  it("CHAT / INTERNET を除いた保存済みストリームの state を復元する", async () => {
    await execInit();

    expect(mocks.restoreStreamListFromKeys).toHaveBeenCalledWith([
      "PLAYBACK",
      "TIMELAPSE",
      "UPLOAD1",
    ]);
  });

  it("接続中の端末へゲインとミュートを同期する", async () => {
    const emit = vi.fn();
    ioState.io = { emit, to: vi.fn() } as any;

    await execInit();

    expect(emit).toHaveBeenCalledWith("gainFromServer", cmdState.GAIN);
    expect(mocks.muteReqEmit).toHaveBeenCalledWith(flagState.mute);
    expect(mocks.broadcastChatRoles).toHaveBeenCalledTimes(1);
    expect(mocks.stopAllTorches).toHaveBeenCalledTimes(1);
  });

  it("失敗時は INIT FAILED を表示して false を返す", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    mocks.initRedis.mockRejectedValueOnce(new Error("redis down"));

    const result = await execInit();

    expect(result).toBe(false);
    expect(mocks.resetAllStates).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith("INIT FAILED", true);
    consoleError.mockRestore();
  });
});
