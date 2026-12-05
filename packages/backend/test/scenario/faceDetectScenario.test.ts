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
  sampleRateState: {
    randomrate: { CHAT: false },
  },
  faceDetectRandomRateState: { CHAT: false },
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
  sampleRateState: mocks.sampleRateState,
  faceDetectRandomRateState: mocks.faceDetectRandomRateState,
}));

import { faceDetectScenario } from "../../src/scenario/faceDetectScenario";

const GUARD_MS = 20_000;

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
    mocks.sampleRateState.randomrate = { CHAT: false };
    mocks.faceDetectRandomRateState.CHAT = false;
  });

  afterEach(() => {
    // 20秒ガードを解除してから実タイマーへ戻す。
    vi.advanceTimersByTime(GUARD_MS);
    vi.useRealTimers();
  });

  it("neutral は録画要求・CHAT/PLAYBACK を開始し、5秒後に CHAT の宛先を全端末へ広げる（認識時は停止しない）", async () => {
    await faceDetectScenario("neutral", "c1");

    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
    expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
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
    expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(true);

    vi.advanceTimersByTime(5000);
    expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);
  });

  it("neutral は CHAT の randomrate を20秒間だけ有効化する", async () => {
    await faceDetectScenario("neutral", "c1");

    expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(true);

    vi.advanceTimersByTime(GUARD_MS);

    expect(mocks.sampleRateState.randomrate.CHAT).toBe(false);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
  });

  it("neutral で検出端末が無い場合は CHAT を全体へ要求し、録画も引数なしで送る", async () => {
    await faceDetectScenario("neutral");

    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.chatReqEmit).toHaveBeenCalledWith();
    expect(mocks.recordEmit).toHaveBeenCalledWith(undefined, false);
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
    expect(mocks.execStreamPreparation).toHaveBeenCalledWith(
      "PLAYBACK",
      "all",
    );
    expect(mocks.streamState.target.CHAT).toEqual([]);
    expect(mocks.currentState.stream.CHAT).toBe(true);

    vi.advanceTimersByTime(5000);
    expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);
  });

  it.each(["happy", "surprised"])(
    "%s は WebRTC 通話を開始し、5秒後に CHAT を開始する（認識時は停止しない）",
    async (expression) => {
      await faceDetectScenario(expression, "c1");

      expect(mocks.execStop).not.toHaveBeenCalled();
      expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
      expect(mocks.startWebRtcCall).toHaveBeenCalledWith("c1", "faceDetect");
      expect(mocks.chatReqEmit).not.toHaveBeenCalled();
      expect(mocks.execStreamPreparation).not.toHaveBeenCalled();
      expect(mocks.glitchState.glitch.CHAT).toBe(false);
      expect(mocks.streamState.target.CHAT).toEqual([]);
      expect(mocks.currentState.stream.CHAT).toBe(false);
      expect(mocks.sampleRateState.randomrate.CHAT).toBe(
        expression === "surprised",
      );
      expect(mocks.faceDetectRandomRateState.CHAT).toBe(
        expression === "surprised",
      );

      // ガード中は再実行しない。
      await faceDetectScenario("neutral", "c2");
      expect(mocks.recordEmit).toHaveBeenCalledTimes(1);
      expect(mocks.chatReqEmit).not.toHaveBeenCalled();

      // 5秒後に CHAT を開始する。
      vi.advanceTimersByTime(4999);
      expect(mocks.chatReqEmit).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
      expect(mocks.streamState.target.CHAT).toEqual(["c1"]);
      expect(mocks.currentState.stream.CHAT).toBe(true);

      // CHAT 開始から5秒後に宛先を全端末へ広げる。
      vi.advanceTimersByTime(5000);
      expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);

      // 実行から20秒で全停止し、顔認識由来の通話を終了する。
      vi.advanceTimersByTime(GUARD_MS - 10000);
      expect(mocks.execStop).toHaveBeenCalledTimes(1);
      expect(mocks.execStop).toHaveBeenLastCalledWith("all");
      expect(mocks.endWebRtcCallIfOrigin).toHaveBeenCalledWith(
        "faceDetect",
        "guard",
      );
      expect(mocks.sampleRateState.randomrate.CHAT).toBe(false);
      expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
    },
  );

  it.each(["sad", "angry", "fearful", "disgusted"])(
    "%s は GLITCH.CHAT を有効化して CHAT/PLAYBACK を開始し、ガード終了時に解除する",
    async (expression) => {
      await faceDetectScenario(expression, "c1");

      // CHAT のみ有効化し、PLAYBACK / TIMELAPSE は変更しない。
      expect(mocks.glitchState.glitch).toEqual({
        CHAT: true,
        PLAYBACK: false,
        TIMELAPSE: false,
      });
      expect(mocks.execStop).not.toHaveBeenCalled();
      expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
      expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
      expect(mocks.execStreamPreparation).toHaveBeenCalledWith(
        "PLAYBACK",
        "c1",
      );
      expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
      expect(mocks.streamState.target.CHAT).toEqual(["c1"]);
      expect(mocks.currentState.stream.CHAT).toBe(true);
      expect(mocks.sampleRateState.randomrate.CHAT).toBe(false);
      expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);

      vi.advanceTimersByTime(5000);
      expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);
      expect(mocks.glitchState.glitch.CHAT).toBe(true);

      // ガード終了（実行から20秒）で CHAT のグリッチを解除する。
      vi.advanceTimersByTime(GUARD_MS - 5000);
      expect(mocks.execStop).toHaveBeenCalledTimes(1);
      expect(mocks.execStop).toHaveBeenLastCalledWith("all");
      expect(mocks.glitchState.glitch.CHAT).toBe(false);
      expect(mocks.sampleRateState.randomrate.CHAT).toBe(false);
      expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
    },
  );

  it.each(["neutral", "surprised"])(
    "事前に randomrate.CHAT が有効な場合、%s のガード終了後も維持する",
    async (expression) => {
      mocks.sampleRateState.randomrate.CHAT = true;

      await faceDetectScenario(expression, "c1");

      expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
      expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);

      vi.advanceTimersByTime(GUARD_MS);

      expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
      expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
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

  it("expression が無い場合は録画とガードだけ行う", async () => {
    await faceDetectScenario(undefined, "c1");

    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
    expect(mocks.execStreamPreparation).not.toHaveBeenCalled();
    expect(mocks.chatReqEmit).not.toHaveBeenCalled();
    expect(mocks.currentState.stream.CHAT).toBe(false);
    expect(mocks.glitchState.glitch.CHAT).toBe(false);

    vi.advanceTimersByTime(GUARD_MS);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");
  });

  it("実行後20秒間は再実行せず、20秒時点で execStop する", async () => {
    await faceDetectScenario("neutral", "c1");
    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.recordEmit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(GUARD_MS - 1);
    await faceDetectScenario("neutral", "c2");
    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.recordEmit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");

    // ガード解除後は再実行できる
    await faceDetectScenario("neutral", "c2");
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.recordEmit).toHaveBeenCalledTimes(2);
  });

  it("セットアップ中に例外が起きても、20秒後にガードを解除して再実行できる", async () => {
    mocks.recordEmit.mockImplementationOnce(() => {
      throw new Error("record failed");
    });

    await expect(faceDetectScenario("neutral", "c1")).rejects.toThrow(
      "record failed",
    );
    // セットアップが途中で失敗しても、解除タイマーは設置済み。
    expect(mocks.execStop).not.toHaveBeenCalled();

    vi.advanceTimersByTime(GUARD_MS);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");
    expect(mocks.glitchState.glitch.CHAT).toBe(false);

    // ガードが解除されているので再実行できる。
    await faceDetectScenario("neutral", "c2");
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.recordEmit).toHaveBeenCalledTimes(2);
  });
});
