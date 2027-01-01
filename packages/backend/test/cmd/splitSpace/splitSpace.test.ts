import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  fadeCmd,
  execChangeBPM,
  helpPrint,
  splitStop,
  execInit,
  handleFaceMaskCommand,
  isStreamCommandBlocked,
  isFaceMaskRunning,
  getFaceMaskRunningStream,
  splitPlaybackWithIndex,
  uploadStream,
  recordAsOtherEmit,
  whisperCommand,
  videoChatTargetCommand,
  setAllFaceDetection,
  setChatTargetIndices,
  clearChatTargets,
} = vi.hoisted(() => ({
  fadeCmd: vi.fn(),
  execChangeBPM: vi.fn(),
  helpPrint: vi.fn(),
  splitStop: vi.fn(),
  execInit: vi.fn(),
  handleFaceMaskCommand: vi.fn(),
  isStreamCommandBlocked: vi.fn(() => false),
  isFaceMaskRunning: vi.fn(() => false),
  getFaceMaskRunningStream: vi.fn(() => "PLAYBACK"),
  splitPlaybackWithIndex: vi.fn(),
  uploadStream: vi.fn(),
  recordAsOtherEmit: vi.fn(),
  whisperCommand: vi.fn(),
  videoChatTargetCommand: vi.fn(),
  setAllFaceDetection: vi.fn(),
  setChatTargetIndices: vi.fn(),
  clearChatTargets: vi.fn(),
}));

vi.mock("../../../src/cmd/splitSpace/fadeCmd", () => ({ fadeCmd }));
vi.mock("../../../src/bpm/changeBpm", () => ({ execChangeBPM }));
vi.mock("../../../src/cmd/help", () => ({ helpPrint }));
vi.mock("../../../src/cmd/splitSpace/splitStop", () => ({ splitStop }));
vi.mock("../../../src/cmd/execInit", () => ({ execInit }));
vi.mock("../../../src/faceMask", () => ({
  handleFaceMaskCommand,
  isStreamCommandBlocked,
}));
vi.mock("../../../src/faceMask/state", () => ({
  isFaceMaskRunning,
  getFaceMaskRunningStream,
}));
vi.mock("../../../src/cmd/splitSpace/splitPlaybackWithIndex", () => ({
  splitPlaybackWithIndex,
}));
vi.mock("../../../src/stream/uploadModule/uploadStream", () => ({
  uploadStream,
}));
vi.mock("../../../src/stream/recordEmit", () => ({ recordAsOtherEmit }));
vi.mock("../../../src/cmd/whisper", () => ({ whisperCommand }));
vi.mock("../../../src/cmd/videoChatTarget", () => ({ videoChatTargetCommand }));
vi.mock("../../../src/cmd/faceDetectCommand", () => ({
  setAllFaceDetection,
}));
vi.mock("../../../src/cmd/chatTargetCommand", () => ({
  setChatTargetIndices,
  clearChatTargets,
}));

import { splitSpace } from "../../../src/cmd/splitSpace/index";
import { cmdState } from "../../../src/state/states/cmdState";
import { ioState } from "../../../src/state/states/ioState";
import {
  beginUpload,
  endUpload,
  isUploading,
} from "../../../src/stream/uploadModule/uploadState";

describe("splitSpace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cmdState.voiceGender = "default";
    cmdState.voiceLang = "en-US";
    cmdState.VOICE = [];
    isFaceMaskRunning.mockReturnValue(false);
    isStreamCommandBlocked.mockReturnValue(false);
    getFaceMaskRunningStream.mockReturnValue("PLAYBACK");
    ioState.io = {
      emit: vi.fn(),
      to: vi.fn(() => ({ emit: vi.fn() })),
    } as any;
  });

  afterEach(() => {
    ioState.io = null;
  });

  it("BPM は数値の場合に execChangeBPM へ渡す", async () => {
    await splitSpace(["BPM", "120"], "c1");

    expect(execChangeBPM).toHaveBeenCalledWith(120);
  });

  it("FADE は fadeCmd へ渡す", async () => {
    await splitSpace(["FADE", "IN"], "c1");

    expect(fadeCmd).toHaveBeenCalledWith(["FADE", "IN"], ["string", "string"]);
  });

  it("WHISPER は引数と入力元を whisperCommand へ渡す", async () => {
    await splitSpace(["WHISPER", "ON"], "c1");

    expect(whisperCommand).toHaveBeenCalledWith(["ON"], undefined, "c1");
  });

  it("VIDEOCHAT FALSE は引数と入力元を videoChatTargetCommand へ渡す", async () => {
    await splitSpace(["VIDEOCHAT", "FALSE"], "c1");

    expect(videoChatTargetCommand).toHaveBeenCalledWith(
      ["FALSE"],
      undefined,
      "c1",
    );
  });

  it("VIDEOCHAT の範囲指定も引数と入力元を videoChatTargetCommand へ渡す", async () => {
    await splitSpace(["VIDEOCHAT", "0.5-2.5"], "c1");

    expect(videoChatTargetCommand).toHaveBeenCalledWith(
      ["0.5-2.5"],
      undefined,
      "c1",
    );
  });

  it("HELP は引数なしで helpPrint を呼ぶ", async () => {
    await splitSpace(["HELP"], "c1");

    expect(helpPrint).toHaveBeenCalledWith([]);
  });

  it("STOP は splitStop へ渡す", async () => {
    await splitSpace(["STOP"], "c1");

    expect(splitStop).toHaveBeenCalledWith(["STOP"]);
  });

  it("ALL FACEDETECT は全端末の顔認識開始を呼ぶ", async () => {
    await splitSpace(["ALL", "FACEDETECT"], "c1");

    expect(setAllFaceDetection).toHaveBeenCalledTimes(1);
    expect(setAllFaceDetection).toHaveBeenCalledWith(true);
  });

  it("ALL FACEDETECT ON/TRUE は全端末の顔認識開始を呼ぶ", async () => {
    await splitSpace(["ALL", "FACEDETECT", "ON"], "c1");
    await splitSpace(["ALL", "FACEDETECT", "TRUE"], "c1");

    expect(setAllFaceDetection).toHaveBeenNthCalledWith(1, true);
    expect(setAllFaceDetection).toHaveBeenNthCalledWith(2, true);
  });

  it("ALL FACEDETECT OFF/FALSE は全端末の顔認識停止を呼ぶ", async () => {
    await splitSpace(["ALL", "FACEDETECT", "OFF"], "c1");
    await splitSpace(["ALL", "FACEDETECT", "FALSE"], "c1");

    expect(setAllFaceDetection).toHaveBeenNthCalledWith(1, false);
    expect(setAllFaceDetection).toHaveBeenNthCalledWith(2, false);
  });

  it("ALL FACEDETECT の不正引数は何も実行せずエラーを表示する", async () => {
    const emit = vi.fn();
    ioState.io = {
      emit: vi.fn(),
      to: vi.fn(() => ({ emit })),
    } as any;

    await splitSpace(["ALL", "FACEDETECT", "MAYBE"], "c1");

    expect(setAllFaceDetection).not.toHaveBeenCalled();
    expect(ioState.io.to).toHaveBeenCalledWith("c1");
    expect(emit).toHaveBeenCalledWith("stringsFromServer", {
      strings: "FACEDETECT: invalid argument MAYBE",
      timeout: true,
    });
  });

  it("末尾スペース付きの INIT は execInit を実行する", async () => {
    await splitSpace(["INIT", ""], "c1");

    expect(execInit).toHaveBeenCalledTimes(1);
  });

  it("TIMELAPSE ON は timelapseFromServer TRUE を送る", async () => {
    await splitSpace(["TIMELAPSE", "ON"], "c1");

    expect(ioState.io?.emit).toHaveBeenCalledWith("timelapseFromServer", {
      cmd: "TRUE",
    });
  });

  it("CHAT IN 0,1,3 は IN 設定を更新する", async () => {
    await splitSpace(["CHAT", "IN", "0,1,3"], "c1");

    expect(setChatTargetIndices).toHaveBeenCalledWith("IN", "0,1,3", "c1");
    expect(clearChatTargets).not.toHaveBeenCalled();
  });

  it("CHAT OUT 0,2,4 は OUT 設定を更新する", async () => {
    await splitSpace(["CHAT", "OUT", "0,2,4"], "c1");

    expect(setChatTargetIndices).toHaveBeenCalledWith("OUT", "0,2,4", "c1");
  });

  it("CHAT IN ALL / CHAT OUT ALL は各設定を解除する", async () => {
    await splitSpace(["CHAT", "IN", "ALL"], "c1");
    await splitSpace(["CHAT", "OUT", "ALL"], "c1");

    expect(setChatTargetIndices).toHaveBeenNthCalledWith(1, "IN", "ALL", "c1");
    expect(setChatTargetIndices).toHaveBeenNthCalledWith(2, "OUT", "ALL", "c1");
  });

  it("CHAT ALL は IN/OUT の両方を解除する", async () => {
    await splitSpace(["CHAT", "ALL"], "c1");

    expect(clearChatTargets).toHaveBeenCalledWith("c1");
  });

  it("FACEMASK PLAYBACK は専用ハンドラへ渡す", async () => {
    await splitSpace(["FACEMASK", "PLAYBACK"], "c1");

    expect(handleFaceMaskCommand).toHaveBeenCalledWith(
      ["FACEMASK", "PLAYBACK"],
      "c1",
    );
  });

  it("FACEMASK TIMELAPSE は専用ハンドラへ渡す", async () => {
    await splitSpace(["FACEMASK", "TIMELAPSE"], "c1");

    expect(handleFaceMaskCommand).toHaveBeenCalledWith(
      ["FACEMASK", "TIMELAPSE"],
      "c1",
    );
  });

  it("FACEMASK 実行中は PLAYBACK <index> を無効化する", async () => {
    isFaceMaskRunning.mockReturnValue(true);
    isStreamCommandBlocked.mockReturnValue(true);

    await splitSpace(["PLAYBACK", "1"], "c1");

    expect(splitPlaybackWithIndex).not.toHaveBeenCalled();
  });

  it("FACEMASK 実行中は同じストリームへのUPLOADをブロックする", async () => {
    isFaceMaskRunning.mockReturnValue(true);
    getFaceMaskRunningStream.mockReturnValue("MY_UPLOAD");

    await splitSpace(["UPLOAD", "MY_UPLOAD"], "c1");
    expect(uploadStream).not.toHaveBeenCalled();

    await splitSpace(["UPLOAD", "OTHER"], "c1");
    expect(uploadStream).toHaveBeenCalledWith(["UPLOAD", "OTHER"]);
  });

  it("UPLOAD はマスク済みストリームを拒否する", async () => {
    await splitSpace(["UPLOAD", "PLAYBACK_MASKED"], "c1");

    expect(uploadStream).not.toHaveBeenCalled();
  });

  it("RECORD AS はマスク済みストリームを拒否する", async () => {
    await splitSpace(["RECORD", "AS", "PLAYBACK_MASKED"], "c1");

    expect(recordAsOtherEmit).not.toHaveBeenCalled();
  });

  it("RECORD AS は通常ストリームを開始する", async () => {
    await splitSpace(["RECORD", "AS", "CUSTOM"], "c1");

    expect(recordAsOtherEmit).toHaveBeenCalledWith("CUSTOM");
  });

  it("UPLOAD中は同じストリームの二重UPLOADを拒否する", async () => {
    beginUpload("DUP");

    await splitSpace(["UPLOAD", "DUP"], "c1");

    expect(uploadStream).not.toHaveBeenCalled();
    endUpload("DUP");
  });

  it("UPLOAD完了後にUPLOAD中フラグを解除する", async () => {
    uploadStream.mockResolvedValueOnce("MY UPLOADED");

    await splitSpace(["UPLOAD", "MY"], "c1");

    expect(uploadStream).toHaveBeenCalledWith(["UPLOAD", "MY"]);
    expect(isUploading("MY")).toBe(false);
  });

  it("VOICE MALE は男声に切り替えて全クライアントへ通知する", async () => {
    await splitSpace(["VOICE", "MALE"], "c1");

    expect(cmdState.voiceGender).toBe("male");
    expect(ioState.io?.emit).toHaveBeenCalledWith("voiceGenderFromServer", {
      gender: "male",
    });
    expect(ioState.io?.emit).toHaveBeenCalledWith("stringsFromServer", {
      strings: "VOICE: male",
      timeout: true,
    });
  });

  it("VOICE FEMALE は女声に切り替えて全クライアントへ通知する", async () => {
    await splitSpace(["VOICE", "FEMALE"], "c1");

    expect(cmdState.voiceGender).toBe("female");
    expect(ioState.io?.emit).toHaveBeenCalledWith("voiceGenderFromServer", {
      gender: "female",
    });
    expect(ioState.io?.emit).toHaveBeenCalledWith("stringsFromServer", {
      strings: "VOICE: female",
      timeout: true,
    });
  });
});
