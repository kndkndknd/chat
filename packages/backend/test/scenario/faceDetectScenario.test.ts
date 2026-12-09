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
    randomrate: { CHAT: false, PLAYBACK: false },
  },
  faceDetectRandomRateState: { CHAT: false, PLAYBACK: false },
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

import { receiveFaceDetectResult } from "../../src/scenario/faceDetectScenario";

const STOP_DELAY_MS = 5_000;
const SILENCE_TIMEOUT_MS = 10_000;

const succeed = (expression = "neutral", detectedClientId = "c1") =>
  receiveFaceDetectResult({ detected: true, expression, detectedClientId });

const fail = (detectedClientId?: string) =>
  receiveFaceDetectResult({ detected: false, detectedClientId });

const failTwice = async (detectedClientId = "c1") => {
  await fail(detectedClientId);
  await fail(detectedClientId);
};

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
    mocks.sampleRateState.randomrate = { CHAT: false, PLAYBACK: false };
    mocks.faceDetectRandomRateState.CHAT = false;
    mocks.faceDetectRandomRateState.PLAYBACK = false;
  });

  afterEach(async () => {
    // 実行中のシナリオを2回失敗→5秒で停止させ、状態とタイマーを片付ける。
    await fail();
    await fail();
    vi.advanceTimersByTime(STOP_DELAY_MS);
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("neutral は録画要求・CHAT/PLAYBACK を開始し、3秒後に CHAT の宛先を全端末へ広げる（認識時は停止しない）", async () => {
    await succeed("neutral", "c1");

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
    expect(mocks.sampleRateState.randomrate.CHAT).toBe(false);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(false);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
    expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(false);

    vi.advanceTimersByTime(3000);
    expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);
  });

  it("surprised は CHAT と PLAYBACK の randomrate を検出停止の5秒後まで有効化する", async () => {
    await succeed("surprised", "c1");

    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
    expect(mocks.execStreamPreparation).toHaveBeenCalledWith("PLAYBACK", "c1");
    expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
    expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(true);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(true);
    expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(true);

    await failTwice("c1");
    vi.advanceTimersByTime(STOP_DELAY_MS - 1);

    expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(true);

    vi.advanceTimersByTime(1);

    expect(mocks.sampleRateState.randomrate.CHAT).toBe(false);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(false);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
    expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(false);
  });

  it("neutral で検出端末が無い場合は CHAT を全体へ要求し、録画も引数なしで送る", async () => {
    await receiveFaceDetectResult({ detected: true, expression: "neutral" });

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

  it("happy は WebRTC 通話と CHAT を同時に開始し、CHAT の宛先を3秒後に広げる（認識時は停止しない）", async () => {
    await succeed("happy", "c1");

    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
    expect(mocks.startWebRtcCall).toHaveBeenCalledWith("c1", "faceDetect");
    expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
    expect(mocks.execStreamPreparation).not.toHaveBeenCalled();
    expect(mocks.glitchState.glitch.CHAT).toBe(false);
    expect(mocks.streamState.target.CHAT).toEqual(["c1"]);
    expect(mocks.currentState.stream.CHAT).toBe(true);
    expect(mocks.sampleRateState.randomrate.CHAT).toBe(false);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(false);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
    expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(false);

    // 検出が続いてもセットアップは再実行しない。
    await succeed("neutral", "c2");
    expect(mocks.recordEmit).toHaveBeenCalledTimes(1);
    expect(mocks.startWebRtcCall).toHaveBeenCalledTimes(1);
    expect(mocks.chatReqEmit).toHaveBeenCalledTimes(1);

    // CHAT 開始から3秒後に宛先を全端末へ広げる。
    vi.advanceTimersByTime(2999);
    expect(mocks.streamState.target.CHAT).toEqual(["c1"]);
    vi.advanceTimersByTime(1);
    expect(mocks.streamState.target.CHAT).toEqual(["c1", "c2"]);

    // 2回連続失敗から5秒で全停止し、顔認識由来の通話を終了する。
    await failTwice("c1");
    vi.advanceTimersByTime(STOP_DELAY_MS);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");
    expect(mocks.endWebRtcCallIfOrigin).toHaveBeenCalledWith(
      "faceDetect",
      "guard",
    );
  });

  it("surprised は WebRTC 通話を開始せず、CHAT と PLAYBACK を開始する", async () => {
    await succeed("surprised", "c1");

    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
    expect(mocks.execStreamPreparation).toHaveBeenCalledWith("PLAYBACK", "c1");
    expect(mocks.chatReqEmit).toHaveBeenCalledWith("c1");
    expect(mocks.currentState.stream.CHAT).toBe(true);
    expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(true);
  });

  it.each(["sad", "angry", "fearful", "disgusted"])(
    "%s は GLITCH.CHAT を有効化して CHAT/PLAYBACK を開始し、停止時に解除する",
    async (expression) => {
      await succeed(expression, "c1");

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
      expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(false);
      expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
      expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(false);

      await failTwice("c1");
      vi.advanceTimersByTime(STOP_DELAY_MS);

      expect(mocks.execStop).toHaveBeenCalledTimes(1);
      expect(mocks.execStop).toHaveBeenLastCalledWith("all");
      expect(mocks.glitchState.glitch.CHAT).toBe(false);
      expect(mocks.sampleRateState.randomrate.CHAT).toBe(false);
      expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(false);
      expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
      expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(false);
    },
  );

  it("事前に CHAT / PLAYBACK の randomrate が有効な場合、surprised の停止後も維持する", async () => {
    mocks.sampleRateState.randomrate.CHAT = true;
    mocks.sampleRateState.randomrate.PLAYBACK = true;

    await succeed("surprised", "c1");

    expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(true);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
    expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(false);

    await failTwice("c1");
    vi.advanceTimersByTime(STOP_DELAY_MS);

    expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(true);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
    expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(false);
  });

  it("事前に CHAT のみ randomrate が有効な場合、surprised は PLAYBACK だけ停止時に解除する", async () => {
    mocks.sampleRateState.randomrate.CHAT = true;

    await succeed("surprised", "c1");

    expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(true);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
    expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(true);

    await failTwice("c1");
    vi.advanceTimersByTime(STOP_DELAY_MS);

    expect(mocks.sampleRateState.randomrate.CHAT).toBe(true);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(false);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
    expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(false);
  });

  it("事前に GLITCH.CHAT が有効な場合、負の表情の停止後も維持する", async () => {
    mocks.glitchState.glitch.CHAT = true;

    await succeed("sad", "c1");

    expect(mocks.glitchState.glitch.CHAT).toBe(true);
    await failTwice("c1");
    vi.advanceTimersByTime(STOP_DELAY_MS);
    expect(mocks.glitchState.glitch.CHAT).toBe(true);
  });

  it.each(["neutral", "happy", "surprised"])(
    "%s は事前に有効な GLITCH.CHAT を解除する",
    async (expression) => {
      mocks.glitchState.glitch.CHAT = true;

      await succeed(expression, "c1");

      expect(mocks.glitchState.glitch.CHAT).toBe(false);
      await failTwice("c1");
      vi.advanceTimersByTime(STOP_DELAY_MS);
      expect(mocks.glitchState.glitch.CHAT).toBe(false);
    },
  );

  it("負の表情の実行中に GLITCH.CHAT を無効化した場合、停止時に再度有効化しない", async () => {
    await succeed("sad", "c1");
    expect(mocks.glitchState.glitch.CHAT).toBe(true);

    mocks.glitchState.glitch.CHAT = false;
    await failTwice("c1");
    vi.advanceTimersByTime(STOP_DELAY_MS);

    expect(mocks.glitchState.glitch.CHAT).toBe(false);
  });

  it("expression が無い場合は録画と停止判定だけ行う", async () => {
    await receiveFaceDetectResult({
      detected: true,
      detectedClientId: "c1",
    });

    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.recordEmit).toHaveBeenCalledWith("c1", false);
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
    expect(mocks.execStreamPreparation).not.toHaveBeenCalled();
    expect(mocks.chatReqEmit).not.toHaveBeenCalled();
    expect(mocks.currentState.stream.CHAT).toBe(false);
    expect(mocks.glitchState.glitch.CHAT).toBe(false);
    expect(mocks.sampleRateState.randomrate.CHAT).toBe(false);
    expect(mocks.sampleRateState.randomrate.PLAYBACK).toBe(false);
    expect(mocks.faceDetectRandomRateState.CHAT).toBe(false);
    expect(mocks.faceDetectRandomRateState.PLAYBACK).toBe(false);

    await failTwice("c1");
    vi.advanceTimersByTime(STOP_DELAY_MS);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");
  });

  it("1回の失敗では停止せず、次の成功で継続する", async () => {
    await succeed("neutral", "c1");

    await fail("c1");
    await succeed("neutral", "c1");
    await fail("c1");
    await succeed("neutral", "c1");

    vi.advanceTimersByTime(STOP_DELAY_MS);
    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.recordEmit).toHaveBeenCalledTimes(1);
  });

  it("2回連続失敗した時点から5秒後に停止する", async () => {
    await succeed("neutral", "c1");

    await fail("c1");
    expect(mocks.execStop).not.toHaveBeenCalled();
    await fail("c1");

    vi.advanceTimersByTime(STOP_DELAY_MS - 1);
    expect(mocks.execStop).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");
  });

  it("5秒待機中に再検出しても停止動作は必ず実行する", async () => {
    await succeed("neutral", "c1");
    await failTwice("c1");

    vi.advanceTimersByTime(1000);
    await succeed("neutral", "c1");

    vi.advanceTimersByTime(STOP_DELAY_MS - 1000 - 1);
    expect(mocks.execStop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    // 待機中の再検出ではセットアップをやり直さない。
    expect(mocks.recordEmit).toHaveBeenCalledTimes(1);

    // 停止後の次の検出は新しいシナリオとして開始する。
    await succeed("neutral", "c1");
    expect(mocks.recordEmit).toHaveBeenCalledTimes(2);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
  });

  it("このシナリオで検出していない端末の失敗通知は無視する", async () => {
    await succeed("neutral", "c1");

    await failTwice("c2");
    vi.advanceTimersByTime(STOP_DELAY_MS);
    expect(mocks.execStop).not.toHaveBeenCalled();

    await failTwice("c1");
    vi.advanceTimersByTime(STOP_DELAY_MS);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
  });

  it("検出通知が途絶えた場合も、猶予後に停止する", async () => {
    await succeed("neutral", "c1");

    vi.advanceTimersByTime(SILENCE_TIMEOUT_MS - 1);
    expect(mocks.execStop).not.toHaveBeenCalled();

    // 通知途絶を検知して停止待ちに入る。
    vi.advanceTimersByTime(1);
    expect(mocks.execStop).not.toHaveBeenCalled();

    vi.advanceTimersByTime(STOP_DELAY_MS - 1);
    expect(mocks.execStop).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");
  });

  it("20秒経過しても検出が続いていれば停止しない", async () => {
    await succeed("neutral", "c1");

    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(2000);
      await succeed("neutral", "c1");
    }

    expect(mocks.execStop).not.toHaveBeenCalled();
    expect(mocks.recordEmit).toHaveBeenCalledTimes(1);
  });

  it("セットアップ中に例外が起きても、検出停止後に停止して再実行できる", async () => {
    mocks.recordEmit.mockImplementationOnce(() => {
      throw new Error("record failed");
    });

    await expect(succeed("neutral", "c1")).rejects.toThrow("record failed");
    expect(mocks.execStop).not.toHaveBeenCalled();

    await failTwice("c1");
    vi.advanceTimersByTime(STOP_DELAY_MS);
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.execStop).toHaveBeenLastCalledWith("all");

    // 停止後は再実行できる。
    await succeed("neutral", "c2");
    expect(mocks.execStop).toHaveBeenCalledTimes(1);
    expect(mocks.recordEmit).toHaveBeenCalledTimes(2);
  });
});
