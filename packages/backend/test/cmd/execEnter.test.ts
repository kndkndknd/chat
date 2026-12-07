import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execCmd: vi.fn(),
  execSinewave: vi.fn(),
  voiceEmit: vi.fn(),
  stringEmit: vi.fn(),
  emojiEmit: vi.fn(),
  torchCmdEmit: vi.fn(),
  portamentChange: vi.fn(),
  sampleRateChange: vi.fn(),
  glitchChange: vi.fn(),
  gridChange: vi.fn(),
  randomStreamOrder: vi.fn(),
  voiceChange: vi.fn(),
  setMute: vi.fn(),
  enableNightMode: vi.fn(),
  disableNightMode: vi.fn(),
  isNightModeActive: vi.fn(),
  loopToggle: vi.fn(),
  sinewaveChange: vi.fn(),
  m5Switch: vi.fn(),
  clientSettingEmit: vi.fn(),
  getActiveWebRtcCall: vi.fn(),
  startWebRtcCall: vi.fn(),
  endWebRtcCall: vi.fn(),
}));

vi.mock("../../src/socket/ioEmit", () => ({
  beatEmit: vi.fn(),
  bpmEmit: vi.fn(),
  chatEmit: vi.fn(),
  chatReqEmit: vi.fn(),
  clientSettingEmit: mocks.clientSettingEmit,
  cmdEmit: vi.fn(),
  emitChangeBPM: vi.fn(),
  emojiEmit: mocks.emojiEmit,
  erasePrintEmit: vi.fn(),
  loopClearEmit: vi.fn(),
  loopToggleEmit: vi.fn(),
  mediaRecReqEmit: vi.fn(),
  muteReqEmit: vi.fn(),
  quantizeEmit: vi.fn(),
  recordReqEmit: vi.fn(),
  stopEmit: vi.fn(),
  streamEmit: vi.fn(),
  stringEmit: mocks.stringEmit,
  tileClearEmit: vi.fn(),
  timelapseEmit: vi.fn(),
  torchCmdEmit: mocks.torchCmdEmit,
  videoBufferEmit: vi.fn(),
  voiceEmit: mocks.voiceEmit,
  voskCallEmit: vi.fn(),
  wholeCmdEmit: vi.fn(),
}));
vi.mock("../../src/cmd/execCmd", () => ({ execCmd: mocks.execCmd }));
vi.mock("../../src/cmd/execSinewave", () => ({ execSinewave: mocks.execSinewave }));
vi.mock("../../src/parameterChange/portamentChange", () => ({
  portamentChange: mocks.portamentChange,
}));
vi.mock("../../src/parameterChange/sampleRateChange", () => ({
  sampleRateChange: mocks.sampleRateChange,
}));
vi.mock("../../src/parameterChange/glitchChange", () => ({
  glitchChange: mocks.glitchChange,
}));
vi.mock("../../src/bpm/gridChange", () => ({ gridChange: mocks.gridChange }));
vi.mock("../../src/parameterChange/randomStreamOrder", () => ({
  randomStreamOrder: mocks.randomStreamOrder,
}));
vi.mock("../../src/parameterChange/voiceChange", () => ({
  voiceChange: mocks.voiceChange,
}));
vi.mock("../../src/cmd/mute", () => ({ setMute: mocks.setMute }));
vi.mock("../../src/nightMode/nightMode", () => ({
  enableNightMode: mocks.enableNightMode,
  disableNightMode: mocks.disableNightMode,
  isNightModeActive: mocks.isNightModeActive,
}));
vi.mock("../../src/stream/loop/loopToggle", () => ({
  loopToggle: mocks.loopToggle,
}));
vi.mock("../../src/cmd/sinewaveChange", () => ({
  sinewaveChange: mocks.sinewaveChange,
}));
vi.mock("../../src/rotate/m5Access", () => ({ m5Switch: mocks.m5Switch }));
vi.mock("../../src/webRTC/callSession", () => ({
  getActiveWebRtcCall: mocks.getActiveWebRtcCall,
  startWebRtcCall: mocks.startWebRtcCall,
  endWebRtcCall: mocks.endWebRtcCall,
}));

import { execEnter, execWebRtcCommand } from "../../src/cmd/execEnter";
import { faceDetectKey } from "../../src/clientSetting/faceDetectPersistence";
import { clientState } from "../../src/state/states/clientState";
import { flagState } from "../../src/state/states/flagState";
import { streamState } from "../../src/state/states/streamState";

const SOLFEGGIO_FREQUENCIES = [285, 396, 417, 528, 639, 741, 852, 963];

describe("execEnter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    flagState.emoji = false;
    clientState.client = {};
    clientState.sinewaveClient = [];
    for (const key of Object.keys(clientState.faceDetectCommand)) {
      delete clientState.faceDetectCommand[key];
    }
    Object.values(streamState.filter).forEach((filter) => {
      filter.flag = false;
    });
    mocks.getActiveWebRtcCall.mockReturnValue(null);
    mocks.startWebRtcCall.mockReturnValue(null);
    mocks.isNightModeActive.mockReturnValue(false);
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("SOLFEGGIO はソルフェジオ周波数から1つ選んで再生する", async () => {
    await execEnter("SOLFEGGIO", "all");

    expect(mocks.execSinewave).toHaveBeenCalledTimes(1);
    expect(SOLFEGGIO_FREQUENCIES).toContain(
      mocks.execSinewave.mock.calls[0][0],
    );
    expect(mocks.execSinewave).toHaveBeenCalledWith(285);
  });

  it("cmdList のコマンドは execCmd へ渡す", async () => {
    await execEnter("BASS", "all");

    expect(mocks.voiceEmit).toHaveBeenCalledWith("BASS", "all");
    expect(mocks.execCmd).toHaveBeenCalledWith("BASS");
  });

  it("パラメータコマンドは対応する変更関数へ渡す", async () => {
    await execEnter("PORTAMENT", "c1");

    expect(mocks.portamentChange).toHaveBeenCalledWith({ source: "c1" });
  });

  it("FILTER は全ストリームのフラグを反転する", async () => {
    await execEnter("FILTER", "c1");

    expect(
      Object.values(streamState.filter).every((filter) => filter.flag),
    ).toBe(true);
    expect(mocks.stringEmit).toHaveBeenCalledWith("FILTER: TOGGLED", true);
  });

  it("FUSEJI / EMOJI はフラグを反転して送信する", async () => {
    await execEnter("FUSEJI", "c1");
    expect(flagState.emoji).toBe(true);
    expect(mocks.emojiEmit).toHaveBeenCalledWith(true);

    await execEnter("EMOJI", "c1");
    expect(flagState.emoji).toBe(false);
    expect(mocks.emojiEmit).toHaveBeenCalledWith(false);
  });

  it("MUTE / UNMUTE は setMute へ渡す", async () => {
    await execEnter("MUTE", "c1");
    expect(mocks.setMute).toHaveBeenCalledWith(true);

    await execEnter("UNMUTE", "c1");
    expect(mocks.setMute).toHaveBeenCalledWith(false);
  });

  it("NIGHTMODE / MORNINGMODE はナイトモードを切り替える", async () => {
    await execEnter("NIGHTMODE", "c1");
    expect(mocks.enableNightMode).toHaveBeenCalledTimes(1);

    await execEnter("MORNINGMODE", "c1");
    expect(mocks.disableNightMode).toHaveBeenCalledTimes(1);
  });

  it("PREVIOUS は cmdList 経由で execCmd へ渡す", async () => {
    await execEnter("PREVIOUS", "c1");

    expect(mocks.voiceEmit).toHaveBeenCalledWith("PREVIOUS", "c1");
    expect(mocks.execCmd).toHaveBeenCalledWith("PREVIOUS");
  });

  it("TWICE / HALF は sinewaveChange へ渡す", async () => {
    await execEnter("TWICE", "c1");
    expect(mocks.sinewaveChange).toHaveBeenCalledWith("TWICE");

    await execEnter("HALF", "c1");
    expect(mocks.sinewaveChange).toHaveBeenCalledWith("HALF");
  });

  it("SELF は対象クライアントのフラグを反転する", async () => {
    clientState.client.c1 = { index: 1, self: false } as any;

    await execEnter("SELF", "c1");

    expect(clientState.client.c1.self).toBe(true);
    expect(mocks.stringEmit).toHaveBeenCalledWith("SELF true", true, "c1");
  });

  it("FACEDETECT は対象クライアントの facedetection を反転して設定を送る", async () => {
    clientState.client.c1 = {
      index: 1,
      self: false,
      facedetection: false,
      hanged: false,
      ipAddress: "10.0.0.1",
      urlPathName: "/1",
    } as any;

    await execEnter("FACEDETECT", "c1");

    expect(clientState.client.c1.facedetection).toBe(true);
    expect(
      clientState.faceDetectCommand[faceDetectKey("10.0.0.1", "/1")],
    ).toBe(true);
    expect(mocks.clientSettingEmit).toHaveBeenCalledWith(
      { facedetection: true, hanged: false },
      "c1",
    );
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "FACEDETECT true",
      true,
      "c1",
    );

    await execEnter("FACEDETECT", "c1");

    expect(clientState.client.c1.facedetection).toBe(false);
    expect(
      clientState.faceDetectCommand[faceDetectKey("10.0.0.1", "/1")],
    ).toBe(false);
    expect(mocks.clientSettingEmit).toHaveBeenLastCalledWith(
      { facedetection: false, hanged: false },
      "c1",
    );
  });

  it("FACEDETECT は未登録クライアントでは設定を変更しない", async () => {
    await execEnter("FACEDETECT", "missing");

    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "FACEDETECT: client is not registered",
      true,
      "missing",
    );
    expect(mocks.clientSettingEmit).not.toHaveBeenCalled();
  });

  it("ナイトモード中の FACEDETECT は強制OFFのままで保存しない", async () => {
    clientState.client.c1 = {
      index: 1,
      self: false,
      facedetection: true,
      hanged: false,
      ipAddress: "10.0.0.1",
      urlPathName: "/1",
    } as any;
    mocks.isNightModeActive.mockReturnValue(true);

    await execEnter("FACEDETECT", "c1");

    expect(clientState.client.c1.facedetection).toBe(false);
    expect(
      clientState.faceDetectCommand[faceDetectKey("10.0.0.1", "/1")],
    ).toBeUndefined();
    expect(mocks.clientSettingEmit).toHaveBeenCalledWith(
      { facedetection: false, hanged: false },
      "c1",
    );
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "FACEDETECT false (night mode)",
      true,
      "c1",
    );
  });

  it("NUMBER は各クライアントの index を表示する", async () => {
    clientState.client.c1 = { index: 1 } as any;

    await execEnter("NUMBER", "c1");

    expect(mocks.stringEmit).toHaveBeenCalledWith("1", true, "c1");
  });

  it("WEBRTC はコマンド実行者を offerer として通話を開始する", async () => {
    clientState.client.c1 = { stream: true } as any;
    mocks.startWebRtcCall.mockReturnValue({
      callId: "call-1",
      offererId: "c1",
      answererId: "c2",
      origin: "command",
    });

    await execEnter("WEBRTC", "c1");

    expect(mocks.startWebRtcCall).toHaveBeenCalledWith("c1", "command");
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "WEBRTC: calling",
      true,
      "c1",
    );
  });

  it("WEBRTC は通話中の端末では終了する", async () => {
    clientState.client.c1 = { stream: true } as any;
    mocks.getActiveWebRtcCall.mockReturnValue({
      callId: "call-1",
      offererId: "c1",
      answererId: "c2",
      origin: "command",
    });

    await execEnter("WEBRTC", "c1");

    expect(mocks.endWebRtcCall).toHaveBeenCalledWith("hangup");
    expect(mocks.stringEmit).toHaveBeenCalledWith("WEBRTC: ended", true, "c1");
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
  });

  it("WEBRTC は未登録クライアントでは開始しない", async () => {
    await execEnter("WEBRTC", "missing");

    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "WEBRTC: client is not registered",
      true,
      "missing",
    );
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
  });

  it("WEBRTC は noStream 端末では開始しない", async () => {
    clientState.client.c1 = { stream: false } as any;

    await execEnter("WEBRTC", "c1");

    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "WEBRTC: no stream client",
      true,
      "c1",
    );
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
  });

  it("WEBRTC は相手がいない場合にエラーを返す", async () => {
    clientState.client.c1 = { stream: true } as any;
    mocks.startWebRtcCall.mockReturnValue(null);

    await execEnter("WEBRTC", "c1");

    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "WEBRTC: no peer available",
      true,
      "c1",
    );
  });

  it("番号指定 WEBRTC は指定 index の端末を相手にする", () => {
    clientState.client.c1 = {
      index: 1,
      stream: true,
      snowLeopard: false,
    } as any;
    clientState.client.c2 = {
      index: 2,
      stream: true,
      snowLeopard: false,
    } as any;
    mocks.startWebRtcCall.mockReturnValue({
      callId: "call-1",
      offererId: "c1",
      answererId: "c2",
      origin: "command",
    });

    execWebRtcCommand("c1", 2);

    expect(mocks.startWebRtcCall).toHaveBeenCalledWith("c1", "command", "c2");
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "WEBRTC: calling 2",
      true,
      "c1",
    );
  });

  it("自分の index が指定された場合はランダムな相手として開始する", () => {
    clientState.client.c1 = {
      index: 1,
      stream: true,
      snowLeopard: false,
    } as any;
    clientState.client.c2 = {
      index: 2,
      stream: true,
      snowLeopard: false,
    } as any;
    mocks.startWebRtcCall.mockReturnValue({
      callId: "call-1",
      offererId: "c1",
      answererId: "c2",
      origin: "command",
    });

    execWebRtcCommand("c1", 1);

    expect(mocks.startWebRtcCall).toHaveBeenCalledWith(
      "c1",
      "command",
      undefined,
    );
    expect(mocks.stringEmit).toHaveBeenCalledWith("WEBRTC: calling", true, "c1");
  });

  it("存在しない index が指定された場合は開始しない", () => {
    clientState.client.c1 = {
      index: 1,
      stream: true,
      snowLeopard: false,
    } as any;

    execWebRtcCommand("c1", 9);

    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "WEBRTC: client 9 is not registered",
      true,
      "c1",
    );
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
  });

  it("通話不可の端末が指定された場合は開始しない", () => {
    clientState.client.c1 = {
      index: 1,
      stream: true,
      snowLeopard: false,
    } as any;
    clientState.client.snow = {
      index: 2,
      stream: true,
      snowLeopard: true,
    } as any;
    clientState.client.nostream = {
      index: 3,
      stream: false,
      snowLeopard: false,
    } as any;

    execWebRtcCommand("c1", 2);
    execWebRtcCommand("c1", 3);

    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "WEBRTC: target is not available",
      true,
      "c1",
    );
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "WEBRTC: target has no stream",
      true,
      "c1",
    );
    expect(mocks.startWebRtcCall).not.toHaveBeenCalled();
  });

  it("通話中に番号を指定した場合は現在の通話を終了せず置換する", () => {
    clientState.client.c1 = {
      index: 1,
      stream: true,
      snowLeopard: false,
    } as any;
    clientState.client.c2 = {
      index: 2,
      stream: true,
      snowLeopard: false,
    } as any;
    mocks.getActiveWebRtcCall.mockReturnValue({
      callId: "call-1",
      offererId: "c1",
      answererId: "c3",
      origin: "command",
    });
    mocks.startWebRtcCall.mockReturnValue({
      callId: "call-2",
      offererId: "c1",
      answererId: "c2",
      origin: "command",
    });

    execWebRtcCommand("c1", 2);

    expect(mocks.endWebRtcCall).not.toHaveBeenCalled();
    expect(mocks.startWebRtcCall).toHaveBeenCalledWith("c1", "command", "c2");
  });
});
