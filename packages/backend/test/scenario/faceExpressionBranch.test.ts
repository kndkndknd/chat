import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execCmd: vi.fn(),
  execSinewave: vi.fn(),
  receiveEnter: vi.fn(async () => undefined),
  playFaceDetectChatEmit: vi.fn(),
  playFaceDetectStreamEmit: vi.fn(),
  getFaceDetectStreamSources: vi.fn(() => ["PLAYBACK", "TIMELAPSE", "EMPTY"]),
  ownFaceDetectCommand: vi.fn(),
  ownFaceDetectSinewave: vi.fn(),
  ownFaceDetectStream: vi.fn(),
  isFaceDetectOwnedStream: vi.fn(() => false),
  clientState: { client: {} as Record<string, unknown> },
  currentState: {
    cmd: { WHITENOISE: [] as string[], FEEDBACK: [] as string[] },
    sinewave: {} as Record<string, number>,
    stream: {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
    } as Record<string, boolean>,
  },
}));

vi.mock("../../src/cmd/execCmd", () => ({ execCmd: mocks.execCmd }));
vi.mock("../../src/cmd/execSinewave", () => ({
  execSinewave: mocks.execSinewave,
}));
vi.mock("../../src/cmd/receiveEnter", () => ({
  receiveEnter: mocks.receiveEnter,
}));
vi.mock("../../src/socket/ioEmit", () => ({
  playFaceDetectChatEmit: mocks.playFaceDetectChatEmit,
  playFaceDetectStreamEmit: mocks.playFaceDetectStreamEmit,
}));
vi.mock("../../src/stream/faceDetectStreams", () => ({
  getFaceDetectStreamSources: mocks.getFaceDetectStreamSources,
}));
vi.mock("../../src/scenario/faceDetectOwnership", () => ({
  ownFaceDetectCommand: mocks.ownFaceDetectCommand,
  ownFaceDetectSinewave: mocks.ownFaceDetectSinewave,
  ownFaceDetectStream: mocks.ownFaceDetectStream,
  isFaceDetectOwnedStream: mocks.isFaceDetectOwnedStream,
}));
vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
  currentState: mocks.currentState,
}));

import { branchFaceExpression } from "../../src/scenario/faceExpressionBranch";

describe("branchFaceExpression", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clientState.client = { c1: { index: 1 } };
    mocks.currentState.cmd.WHITENOISE = [];
    mocks.currentState.cmd.FEEDBACK = [];
    mocks.currentState.sinewave = {};
    mocks.currentState.stream = {
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      EMPTY: false,
    };
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("neutral は対象端末で 200〜20000Hz のランダムなサイン波を再生し所有登録する", async () => {
    await branchFaceExpression("neutral", "c1");

    expect(mocks.execSinewave).toHaveBeenCalledTimes(1);
    expect(mocks.execSinewave).toHaveBeenCalledWith(200, "c1");
    expect(mocks.ownFaceDetectSinewave).toHaveBeenCalledWith("c1", "c1", 200);
    expect(mocks.execCmd).not.toHaveBeenCalled();
  });

  it("neutral は既にサイン波が鳴っている端末では上書きも所有もしない", async () => {
    mocks.currentState.sinewave.c1 = 440;

    await branchFaceExpression("neutral", "c1");

    expect(mocks.execSinewave).not.toHaveBeenCalled();
    expect(mocks.ownFaceDetectSinewave).not.toHaveBeenCalled();
  });

  it("neutral の周波数は 200〜20000Hz の範囲に収まる", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);

    await branchFaceExpression("neutral", "c1");

    expect(mocks.execSinewave).toHaveBeenCalledWith(200 + 0.5 * 19800, "c1");
  });

  it("disgusted は対象端末で WHITENOISE コマンドを実行し所有登録する", async () => {
    await branchFaceExpression("disgusted", "c1");

    expect(mocks.execCmd).toHaveBeenCalledTimes(1);
    expect(mocks.execCmd).toHaveBeenCalledWith("WHITENOISE", "c1");
    expect(mocks.ownFaceDetectCommand).toHaveBeenCalledWith(
      "c1",
      "WHITENOISE",
      "c1",
    );
    expect(mocks.execSinewave).not.toHaveBeenCalled();
  });

  it("disgusted は既に WHITENOISE が有効な端末では何もしない", async () => {
    mocks.currentState.cmd.WHITENOISE = ["c1"];

    await branchFaceExpression("disgusted", "c1");

    expect(mocks.execCmd).not.toHaveBeenCalled();
    expect(mocks.ownFaceDetectCommand).not.toHaveBeenCalled();
  });

  it("sad は対象端末で FEEDBACK コマンドを実行し所有登録する", async () => {
    await branchFaceExpression("sad", "c1");

    expect(mocks.execCmd).toHaveBeenCalledTimes(1);
    expect(mocks.execCmd).toHaveBeenCalledWith("FEEDBACK", "c1");
    expect(mocks.ownFaceDetectCommand).toHaveBeenCalledWith(
      "c1",
      "FEEDBACK",
      "c1",
    );
    expect(mocks.execSinewave).not.toHaveBeenCalled();
  });

  it("angry は対象端末で CLICK コマンドを実行し所有登録しない", async () => {
    await branchFaceExpression("angry", "c1");

    expect(mocks.execCmd).toHaveBeenCalledTimes(1);
    expect(mocks.execCmd).toHaveBeenCalledWith("CLICK", "c1");
    expect(mocks.ownFaceDetectCommand).not.toHaveBeenCalled();
    expect(mocks.execSinewave).not.toHaveBeenCalled();
  });

  it("happy は対象端末へ保持中の chat バッファ再生を指示し、通常の CHAT も実行・所有登録する", async () => {
    await branchFaceExpression("happy", "c1");

    expect(mocks.playFaceDetectChatEmit).toHaveBeenCalledTimes(1);
    expect(mocks.playFaceDetectChatEmit).toHaveBeenCalledWith("c1");
    expect(mocks.receiveEnter).toHaveBeenCalledTimes(1);
    expect(mocks.receiveEnter).toHaveBeenCalledWith("CHAT", "c1", ["c1"]);
    expect(mocks.ownFaceDetectStream).toHaveBeenCalledWith("c1", "CHAT");
    expect(mocks.execCmd).not.toHaveBeenCalled();
    expect(mocks.execSinewave).not.toHaveBeenCalled();
    expect(mocks.playFaceDetectStreamEmit).not.toHaveBeenCalled();
  });

  it("happy は既に CHAT が独立して動作中なら通常 CHAT を再実行せず所有もしない", async () => {
    mocks.currentState.stream.CHAT = true;

    await branchFaceExpression("happy", "c1");

    expect(mocks.playFaceDetectChatEmit).toHaveBeenCalledWith("c1");
    expect(mocks.receiveEnter).not.toHaveBeenCalled();
    expect(mocks.ownFaceDetectStream).not.toHaveBeenCalled();
  });

  it("happy は別の顔認識が開始済みの CHAT なら所有者に加わる", async () => {
    mocks.currentState.stream.CHAT = true;
    mocks.isFaceDetectOwnedStream.mockReturnValueOnce(true);

    await branchFaceExpression("happy", "c1");

    expect(mocks.receiveEnter).not.toHaveBeenCalled();
    expect(mocks.ownFaceDetectStream).toHaveBeenCalledWith("c1", "CHAT");
  });

  it.each(["fearful", "surprised"])(
    "%s は対象端末へランダム選択したストリームの再生指示とストリーム開始・所有登録を行う",
    async (expression) => {
      await branchFaceExpression(expression, "c1");

      expect(mocks.playFaceDetectStreamEmit).toHaveBeenCalledTimes(1);
      expect(mocks.playFaceDetectStreamEmit).toHaveBeenCalledWith(
        "PLAYBACK",
        "c1",
      );
      expect(mocks.receiveEnter).toHaveBeenCalledTimes(1);
      expect(mocks.receiveEnter).toHaveBeenCalledWith("PLAYBACK", "c1");
      expect(mocks.ownFaceDetectStream).toHaveBeenCalledWith("c1", "PLAYBACK");
      expect(mocks.execCmd).not.toHaveBeenCalled();
      expect(mocks.execSinewave).not.toHaveBeenCalled();
      expect(mocks.playFaceDetectChatEmit).not.toHaveBeenCalled();
    },
  );

  it("fearful は既に独立して動作中のストリームなら開始・所有せず再生指示のみ行う", async () => {
    mocks.currentState.stream.PLAYBACK = true;

    await branchFaceExpression("fearful", "c1");

    expect(mocks.playFaceDetectStreamEmit).toHaveBeenCalledWith(
      "PLAYBACK",
      "c1",
    );
    expect(mocks.receiveEnter).not.toHaveBeenCalled();
    expect(mocks.ownFaceDetectStream).not.toHaveBeenCalled();
  });

  it("fearful は別の顔認識が開始済みのストリームなら所有者に加わる", async () => {
    mocks.currentState.stream.PLAYBACK = true;
    mocks.isFaceDetectOwnedStream.mockReturnValueOnce(true);

    await branchFaceExpression("fearful", "c1");

    expect(mocks.receiveEnter).not.toHaveBeenCalled();
    expect(mocks.ownFaceDetectStream).toHaveBeenCalledWith("c1", "PLAYBACK");
  });

  it("fearful は Math.random に応じたストリームを選択する", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);

    await branchFaceExpression("fearful", "c1");

    expect(mocks.playFaceDetectStreamEmit).toHaveBeenCalledWith("EMPTY", "c1");
    expect(mocks.receiveEnter).toHaveBeenCalledWith("EMPTY", "c1");
  });

  it("対象ストリームが無い場合は fearful でも何も実行しない", async () => {
    mocks.getFaceDetectStreamSources.mockReturnValueOnce([]);

    await branchFaceExpression("fearful", "c1");

    expect(mocks.playFaceDetectStreamEmit).not.toHaveBeenCalled();
    expect(mocks.receiveEnter).not.toHaveBeenCalled();
  });

  it.each(["unknown", undefined])(
    "%s は何も実行しない",
    async (expression) => {
      await branchFaceExpression(expression, "c1");

      expect(mocks.execCmd).not.toHaveBeenCalled();
      expect(mocks.execSinewave).not.toHaveBeenCalled();
      expect(mocks.receiveEnter).not.toHaveBeenCalled();
      expect(mocks.playFaceDetectChatEmit).not.toHaveBeenCalled();
      expect(mocks.playFaceDetectStreamEmit).not.toHaveBeenCalled();
      expect(mocks.ownFaceDetectCommand).not.toHaveBeenCalled();
      expect(mocks.ownFaceDetectSinewave).not.toHaveBeenCalled();
      expect(mocks.ownFaceDetectStream).not.toHaveBeenCalled();
    },
  );

  it("未登録の端末IDでは何も実行しない", async () => {
    await branchFaceExpression("neutral", "missing");

    expect(mocks.execCmd).not.toHaveBeenCalled();
    expect(mocks.execSinewave).not.toHaveBeenCalled();
    expect(mocks.receiveEnter).not.toHaveBeenCalled();
    expect(mocks.playFaceDetectChatEmit).not.toHaveBeenCalled();
    expect(mocks.playFaceDetectStreamEmit).not.toHaveBeenCalled();
    expect(mocks.ownFaceDetectCommand).not.toHaveBeenCalled();
    expect(mocks.ownFaceDetectSinewave).not.toHaveBeenCalled();
    expect(mocks.ownFaceDetectStream).not.toHaveBeenCalled();
  });
});
