import { describe, expect, test, vi, beforeEach } from "vitest";

vi.mock("../../../src/state", () => ({
  clientState: {
    client: { c1: { index: 1 }, c2: { index: 2 } },
    cmdClient: ["c1"],
  },
  currentState: { cmd: { WHITENOISE: [] } },
  streamState: { target: {} },
  flagState: { mute: false },
}));

vi.mock("../../../src/data", () => ({
  cmdList: {
    NOISE: "WHITENOISE",
    WHITENOISE: "WHITENOISE",
    SIMULATE: "SIMULATE",
  },
  streamList: ["PLAYBACK", "TIMELAPSE", "EMPTY"],
}));

vi.mock("../../../src/cmd/execCmd", () => ({ execCmd: vi.fn() }));
vi.mock("../../../src/stream/recordEmit", () => ({
  recordEmit: vi.fn(),
  recordAsOtherEmit: vi.fn(),
}));
vi.mock("../../../src/cmd/execSinewave", () => ({ execSinewave: vi.fn() }));
vi.mock("../../../src/parameterChange", () => ({ parameterChange: vi.fn() }));
vi.mock("../../../src/cmd/notTargetEmit", () => ({ notTargetEmit: vi.fn() }));
vi.mock("../../../src/socket/ioEmit", () => ({
  stringEmit: vi.fn(),
  muteReqEmit: vi.fn(),
}));
vi.mock("../../../src/stream/chatPreparation", () => ({ chatPreparation: vi.fn() }));
vi.mock("../../../src/cmd/splitSpace/splitQuantize", () => ({ splitQuantize: vi.fn() }));
vi.mock("../../../src/cmd/splitSpace/numPaSwitch", () => ({ numPaSwitch: vi.fn() }));
vi.mock("../../../src/cmd/execStreamPreparation", () => ({
  execStreamPreparation: vi.fn(),
}));
vi.mock("../../../src/stream/quantize/splitBeat", () => ({ splitBeat: vi.fn() }));
vi.mock("../../../src/bpm/changeBpm", () => ({ execChangeBPM: vi.fn() }));
vi.mock("../../../src/cmd/noiseCancel", () => ({ noiseCancel: vi.fn() }));
vi.mock("../../../src/cmd/whisper", () => ({ whisperCommand: vi.fn() }));
vi.mock("../../../src/cmd/execTorch", () => ({ execTorch: vi.fn() }));
vi.mock("../../../src/cmd/videoChatTarget", () => ({
  videoChatTargetCommand: vi.fn(),
}));

import { numTarget } from "../../../src/cmd/splitSpace/numTarget";
import { execChangeBPM } from "../../../src/bpm/changeBpm";
import { splitBeat } from "../../../src/stream/quantize/splitBeat";
import { muteReqEmit, stringEmit } from "../../../src/socket/ioEmit";
import { execCmd } from "../../../src/cmd/execCmd";
import { currentState } from "../../../src/state";
import { noiseCancel } from "../../../src/cmd/noiseCancel";
import { whisperCommand } from "../../../src/cmd/whisper";
import { execTorch } from "../../../src/cmd/execTorch";
import { videoChatTargetCommand } from "../../../src/cmd/videoChatTarget";

describe("numTarget cmd alias", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentState.cmd.WHITENOISE = [];
  });

  test("NOISE は WHITENOISE に解決して execCmd を呼ぶ", () => {
    numTarget(["c1"], ["NOISE"], ["string"]);
    expect(execCmd).toHaveBeenCalledWith("WHITENOISE", "c1", true);
  });

  test("WHITENOISE はそのまま execCmd を呼ぶ", () => {
    numTarget(["c1"], ["WHITENOISE"], ["string"]);
    expect(execCmd).toHaveBeenCalledWith("WHITENOISE", "c1", true);
  });

  test("SIMULATE は currentState.cmd に無くても対象端末のみに execCmd を呼ぶ", () => {
    expect(() => numTarget(["c1"], ["SIMULATE"], ["string"])).not.toThrow();
    expect(execCmd).toHaveBeenCalledWith("SIMULATE", "c1", true);
    expect(stringEmit).not.toHaveBeenCalled();
  });

  test("未定義コマンドでもエラーにならず not cmd を返す", () => {
    expect(() => numTarget(["c1"], ["UNKNOWN"], ["string"])).not.toThrow();
    expect(stringEmit).toHaveBeenCalledWith("not cmd", true, "c1");
    expect(execCmd).not.toHaveBeenCalled();
  });

  test("MUTE は対象指定に関係なく全体ミュートを1回送る", () => {
    numTarget(["c1", "c2"], ["MUTE"], ["string"]);
    expect(muteReqEmit).toHaveBeenCalledTimes(1);
    expect(muteReqEmit).toHaveBeenCalledWith(true);
  });

  test("NOISECANCEL は対象クライアントだけをトグルする", () => {
    numTarget(["c1"], ["NOISECANCEL"], ["string"]);
    expect(noiseCancel).toHaveBeenCalledWith("c1");
  });

  test("WHISPER は対象クライアントと引数を whisperCommand へ渡す", () => {
    numTarget(["c1"], ["WHISPER"], ["string"], "input");
    expect(whisperCommand).toHaveBeenLastCalledWith([], ["c1"], "input");

    numTarget(["c2"], ["WHISPER", "OFF"], ["string", "string"], "input");
    expect(whisperCommand).toHaveBeenLastCalledWith(["OFF"], ["c2"], "input");
  });

  test("VIDEOCHAT TRUE/FALSE は対象端末と入力元を videoChatTargetCommand へ渡す", () => {
    numTarget(
      ["c1"],
      ["VIDEOCHAT", "FALSE"],
      ["string", "string"],
      "c2",
    );
    expect(videoChatTargetCommand).toHaveBeenLastCalledWith(
      ["FALSE"],
      ["c1"],
      "c2",
    );

    numTarget(
      ["c1", "c2"],
      ["VIDEOCHAT", "TRUE"],
      ["string", "string"],
      "input",
    );
    expect(videoChatTargetCommand).toHaveBeenLastCalledWith(
      ["TRUE"],
      ["c1", "c2"],
      "input",
    );
  });

  test("STEADY / BLINK / TORCH は対象と入力元を execTorch へ渡す", () => {
    numTarget(["c1"], ["STEADY"], ["string"], "c2");
    expect(execTorch).toHaveBeenLastCalledWith("steady", ["c1"], "c2");

    numTarget(["c1"], ["BLINK"], ["string"], "c2");
    expect(execTorch).toHaveBeenLastCalledWith("blink", ["c1"], "c2");

    numTarget(["c1"], ["TORCH"], ["string"], "c2");
    expect(execTorch).toHaveBeenLastCalledWith("blink", ["c1"], "c2");
  });

  test("MUTE OFF は全体のミュート解除を送る", () => {
    numTarget(["c1"], ["MUTE", "OFF"], ["string", "string"]);
    expect(muteReqEmit).toHaveBeenCalledWith(false);
  });

  test("target が存在しない場合は MUTE を送信しない", () => {
    numTarget([undefined as unknown as string], ["MUTE"], ["string"]);
    expect(muteReqEmit).not.toHaveBeenCalled();
  });

  test("MUTE の不正な引数はエラー表示し、送信しない", () => {
    numTarget(["c1"], ["MUTE", "FOO"], ["string", "string"]);
    expect(muteReqEmit).not.toHaveBeenCalled();
    expect(stringEmit).toHaveBeenCalledWith(
      "MUTE: invalid argument FOO",
      true,
      "c1",
    );
  });
});

describe("numTarget BPM", () => {
  beforeEach(() => vi.clearAllMocks());

  test("BPM <number> は対象クライアントの execChangeBPM を呼ぶ", () => {
    numTarget(["c1"], ["BPM", "60"], ["string", "number"]);
    expect(execChangeBPM).toHaveBeenCalledWith(60, { target: "c1" });
  });

  test("BPM <number> は対象クライアントにのみ textPrint を送る", () => {
    numTarget(["c1"], ["BPM", "60"], ["string", "number"]);
    expect(stringEmit).toHaveBeenCalledTimes(1);
    expect(stringEmit).toHaveBeenCalledWith("BPM:60", true, "c1");
  });

  test("複数 target それぞれに execChangeBPM を呼ぶ", () => {
    numTarget(["c1", "c2"], ["BPM", "120"], ["string", "number"]);
    expect(execChangeBPM).toHaveBeenCalledTimes(2);
    expect(execChangeBPM).toHaveBeenCalledWith(120, { target: "c1" });
    expect(execChangeBPM).toHaveBeenCalledWith(120, { target: "c2" });
    expect(stringEmit).toHaveBeenCalledWith("BPM:120", true, "c1");
    expect(stringEmit).toHaveBeenCalledWith("BPM:120", true, "c2");
  });

  test("target が undefined のときは execChangeBPM を呼ばない", () => {
    numTarget([undefined as unknown as string], ["BPM", "60"], [
      "string",
      "number",
    ]);
    expect(execChangeBPM).not.toHaveBeenCalled();
    expect(stringEmit).not.toHaveBeenCalled();
  });
});

describe("numTarget BEAT", () => {
  beforeEach(() => vi.clearAllMocks());

  test("BEAT <number> は対象クライアントの splitBeat を呼ぶ", () => {
    numTarget(["c1"], ["BEAT", "16"], ["string", "number"]);
    expect(splitBeat).toHaveBeenCalledWith(16, { target: "c1" });
  });

  test("BEAT <number> <stream> は対象と stream を渡して splitBeat を呼ぶ", () => {
    numTarget(["c1"], ["BEAT", "16", "PLAYBACK"], [
      "string",
      "number",
      "string",
    ]);
    expect(splitBeat).toHaveBeenCalledWith(16, {
      target: "c1",
      stream: "PLAYBACK",
    });
  });

  test("BEAT target が undefined のときは splitBeat を呼ばない", () => {
    numTarget([undefined as unknown as string], ["BEAT", "16"], [
      "string",
      "number",
    ]);
    expect(splitBeat).not.toHaveBeenCalled();
  });
});
