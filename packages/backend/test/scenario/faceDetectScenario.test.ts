import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execStop: vi.fn(),
  recordEmit: vi.fn(),
  chatReqEmit: vi.fn(),
  startWebRtcCall: vi.fn(),
  endWebRtcCallIfOrigin: vi.fn(),
  execStreamPreparation: vi.fn(),
  clientState: { client: {} as Record<string, unknown> },
  currentState: { stream: { CHAT: false } },
  streamState: { target: { CHAT: [] as string[] } },
  glitchState: {
    glitch: { CHAT: false, PLAYBACK: false, TIMELAPSE: false },
  },
}));

vi.mock("../../src/cmd/execStop", () => ({ execStop: mocks.execStop }));
vi.mock("../../src/cmd/execStreamPreparation", () => ({
  execStreamPreparation: mocks.execStreamPreparation,
}));
vi.mock("../../src/stream/recordEmit", () => ({
  recordEmit: mocks.recordEmit,
}));
vi.mock("../../src/socket/ioEmit", () => ({
  chatReqEmit: mocks.chatReqEmit,
}));
vi.mock("../../src/webRTC/callSession", () => ({
  startWebRtcCall: mocks.startWebRtcCall,
  endWebRtcCallIfOrigin: mocks.endWebRtcCallIfOrigin,
}));
vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
  currentState: mocks.currentState,
  streamState: mocks.streamState,
  glitchState: mocks.glitchState,
}));

import { faceDetectScenario } from "../../src/scenario/faceDetectScenario";

const GUARD_MS = 60_000;

describe("faceDetectScenario", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.execStop.mockClear();
    mocks.recordEmit.mockClear();
    mocks.chatReqEmit.mockClear();
    mocks.startWebRtcCall.mockClear();
    mocks.endWebRtcCallIfOrigin.mockClear();
    mocks.execStreamPreparation.mockClear();
    mocks.clientState.client = { c1: {}, c2: {} };
    mocks.currentState.stream = { CHAT: false };
    mocks.streamState.target = { CHAT: [] };
    mocks.glitchState.glitch = {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
    };
  });

  afterEach(() => {
    // 60秒ガードを解除してから実タイマーへ戻す。
    vi.advanceTimersByTime(GUARD_MS);
    vi.useRealTimers();
  });

  it("neutral は全停止・CHAT/PLAYBACK 開始・録画要求を行い、5秒後に CHAT の宛先を全端末へ広げる", async () => {
    await faceDetectScenario("neutral", "c1");

    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.execStop).toHaveBeenNthCalledWith(1, "all");
    expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
    expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
    expect(mocks.execStreamPreparation).toHaveBeenCalledWith(
      "PLAYBACK",
      "c1",
    );
    expect(mocks.glitchState.glitch).toEqual({
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
    });
    expect(mocks.streamState.target.CHAT).toEqual(["c1"]);
    expect(mocks.currentState.stream.CHAT).toBe(true);

    vi.advanceTimersByTime(5000);
    expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);
  });

  it("neutral で検出端末が無い場合は CHAT を全体へ要求し、録画も引数なしで送る", async () => {
    await faceDetectScenario("neutral");

    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.chatReqEmit).toHaveBeenCalledWith();
    expect(mocks.recordEmit).toHaveBeenCalledWith(undefined, false);
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
    expect(mocks.execStreamPreparation).toHaveBeenCalledWith(
      "PLAYBACK",
      "all",
    );
    expect(mocks.streamState.target.CHAT).toEqual([]);
    expect(mocks.currentState.stream.CHAT).toBe(true);
  });

  it("happy は停止・録画・ガードに加えて WebRTC 通話と CHAT を開始する", async () => {
    await faceDetectScenario("happy", "c1");

    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
    expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
    expect(mocks.startWebRtcCall).toHaveBeenCalledWith("c1", "faceDetect");
    expect(mocks.execStreamPreparation).not.toHaveBeenCalled();
    expect(mocks.glitchState.glitch.CHAT).toBe(false);
    expect(mocks.streamState.target.CHAT).toEqual(["c1"]);
    expect(mocks.currentState.stream.CHAT).toBe(true);

    // ガード中は再実行しない。
    await faceDetectScenario("neutral", "c2");
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.chatReqEmit).toHaveBeenCalledTimes(1);

    // 5秒後に CHAT の宛先を全端末へ広げる。
    vi.advanceTimersByTime(5000);
    expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);

    vi.advanceTimersByTime(GUARD_MS - 5000);
    expect(mocks.execStop).toHaveBeenCalledTimes(2);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");
    expect(mocks.endWebRtcCallIfOrigin).toHaveBeenCalledWith(
      "faceDetect",
      "guard",
    );
  });

  it("surprised は happy と同じく WebRTC 通話と CHAT を開始する", async () => {
    await faceDetectScenario("surprised", "c1");

    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
    expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
    expect(mocks.startWebRtcCall).toHaveBeenCalledWith("c1", "faceDetect");
    expect(mocks.execStreamPreparation).not.toHaveBeenCalled();
    expect(mocks.glitchState.glitch.CHAT).toBe(false);
    expect(mocks.streamState.target.CHAT).toEqual(["c1"]);
    expect(mocks.currentState.stream.CHAT).toBe(true);

    vi.advanceTimersByTime(5000);
    expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);
  });

  it.each(["sad", "angry", "fearful", "disgusted"])(
    "%s は GLITCH.CHAT を有効化して neutral と同じ CHAT 開始を行い、ガード終了時に解除する",
    async (expression) => {
      await faceDetectScenario(expression, "c1");

      // CHAT のみ有効化し、PLAYBACK / TIMELAPSE は変更しない。
      expect(mocks.glitchState.glitch).toEqual({
        CHAT: true,
        PLAYBACK: false,
        TIMELAPSE: false,
      });
      expect(mocks.execStop).toHaveBeenCalledTimes(1);
      expect(mocks.execStop).toHaveBeenNthCalledWith(1, "all");
      expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
      expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
      expect(mocks.execStreamPreparation).toHaveBeenCalledWith(
        "PLAYBACK",
        "c1",
      );
      expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
      expect(mocks.streamState.target.CHAT).toEqual(["c1"]);
      expect(mocks.currentState.stream.CHAT).toBe(true);

      vi.advanceTimersByTime(5000);
      expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);
      expect(mocks.glitchState.glitch.CHAT).toBe(true);

      // ガード終了（実行から60秒）で CHAT のグリッチを解除する。
      vi.advanceTimersByTime(GUARD_MS - 5000);
      expect(mocks.execStop).toHaveBeenCalledTimes(2);
      expect(mocks.execStop).toHaveBeenLastCalledWith("all");
      expect(mocks.glitchState.glitch.CHAT).toBe(false);
    },
  );

  it("事前に GLITCH.CHAT が有効な場合、負の表情のガード終了後も維持する", async () => {
    mocks.glitchState.glitch.CHAT = true;

    await faceDetectScenario("sad", "c1");

    expect(mocks.glitchState.glitch.CHAT).toBe(true);
    vi.advanceTimersByTime(GUARD_MS);
    expect(mocks.glitchState.glitch.CHAT).toBe(true);
  });

  it("neutral は事前に有効な GLITCH.CHAT を変更しない", async () => {
    mocks.glitchState.glitch.CHAT = true;

    await faceDetectScenario("neutral", "c1");

    expect(mocks.glitchState.glitch.CHAT).toBe(true);
    vi.advanceTimersByTime(GUARD_MS);
    expect(mocks.glitchState.glitch.CHAT).toBe(true);
  });

  it("負の表情のガード中に GLITCH.CHAT を無効化した場合、ガード終了時に再度有効化しない", async () => {
    await faceDetectScenario("sad", "c1");
    expect(mocks.glitchState.glitch.CHAT).toBe(true);

    mocks.glitchState.glitch.CHAT = false;
    vi.advanceTimersByTime(GUARD_MS);

    expect(mocks.glitchState.glitch.CHAT).toBe(false);
  });

  it("expression が無い場合は neutral 以外と同じ扱いになる", async () => {
    await faceDetectScenario(undefined, "c1");

    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
    expect(mocks.execStreamPreparation).not.toHaveBeenCalled();
    expect(mocks.chatReqEmit).not.toHaveBeenCalled();
    expect(mocks.currentState.stream.CHAT).toBe(false);
    expect(mocks.glitchState.glitch.CHAT).toBe(false);
  });

  it("実行後60秒間は再実行せず、60秒時点で execStop する", async () => {
    await faceDetectScenario("neutral", "c1");
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.recordEmit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(GUARD_MS - 1);
    await faceDetectScenario("neutral", "c2");
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.recordEmit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(mocks.execStop).toHaveBeenCalledTimes(2);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");

    // ガード解除後は再実行できる
    await faceDetectScenario("neutral", "c2");
    expect(mocks.execStop).toHaveBeenCalledTimes(3);
    expect(mocks.recordEmit).toHaveBeenCalledTimes(2);
  });

  it("セットアップ中に例外が起きても、60秒後にガードを解除して再実行できる", async () => {
    mocks.execStop.mockImplementationOnce(() => {
      throw new Error("stop failed");
    });

    await expect(faceDetectScenario("neutral", "c1")).rejects.toThrow(
      "stop failed",
    );
    // セットアップが途中で失敗しても、解除タイマーは設置済み。
    expect(mocks.execStop).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(GUARD_MS);
    expect(mocks.execStop).toHaveBeenCalledTimes(2);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");
    expect(mocks.glitchState.glitch.CHAT).toBe(false);

    // ガードが解除されているので再実行できる。
    await faceDetectScenario("neutral", "c2");
    expect(mocks.execStop).toHaveBeenCalledTimes(3);
  });
});
