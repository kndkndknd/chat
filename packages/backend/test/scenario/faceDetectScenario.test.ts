import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execStop: vi.fn(),
  recordEmit: vi.fn(),
  chatReqEmit: vi.fn(),
  clientState: { client: {} as Record<string, unknown> },
  currentState: { stream: { CHAT: false } },
  streamState: { target: { CHAT: [] as string[] } },
}));

vi.mock("../../src/cmd/execStop", () => ({ execStop: mocks.execStop }));
vi.mock("../../src/stream/recordEmit", () => ({
  recordEmit: mocks.recordEmit,
}));
vi.mock("../../src/socket/ioEmit", () => ({
  chatReqEmit: mocks.chatReqEmit,
}));
vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
  currentState: mocks.currentState,
  streamState: mocks.streamState,
}));

import { faceDetectScenario } from "../../src/scenario/faceDetectScenario";

describe("faceDetectScenario", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.execStop.mockClear();
    mocks.recordEmit.mockClear();
    mocks.chatReqEmit.mockClear();
    mocks.clientState.client = { c1: {}, c2: {} };
    mocks.currentState.stream = { CHAT: false };
    mocks.streamState.target = { CHAT: [] };
  });

  afterEach(() => {
    // 20秒ガードを解除してから実タイマーへ戻す。
    vi.advanceTimersByTime(20000);
    vi.useRealTimers();
  });

  it("全停止・CHAT 開始・録画要求を行い、5秒後に CHAT の宛先を全端末へ広げる", async () => {
    await faceDetectScenario("c1");

    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
    expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
    expect(mocks.streamState.target.CHAT).toEqual(["c1"]);
    expect(mocks.currentState.stream.CHAT).toBe(true);

    vi.advanceTimersByTime(5000);
    expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);
  });

  it("検出端末が無い場合は CHAT を全体へ要求し、録画も引数なしで送る", async () => {
    await faceDetectScenario();

    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.chatReqEmit).toHaveBeenCalledWith();
    expect(mocks.recordEmit).toHaveBeenCalledWith(undefined, false);
    expect(mocks.currentState.stream.CHAT).toBe(true);
  });

  it("実行後20秒間は再実行せず、20秒時点で execStop する", async () => {
    await faceDetectScenario("c1");
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.recordEmit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(19999);
    await faceDetectScenario("c2");
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.recordEmit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(mocks.execStop).toHaveBeenCalledTimes(2);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");

    // ガード解除後は再実行できる
    await faceDetectScenario("c2");
    expect(mocks.execStop).toHaveBeenCalledTimes(3);
    expect(mocks.recordEmit).toHaveBeenCalledTimes(2);
  });
});
