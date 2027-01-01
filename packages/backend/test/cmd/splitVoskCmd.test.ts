import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stringEmit: vi.fn(),
  voskCallEmit: vi.fn(),
  voskModelEmit: vi.fn(),
  voskTimbreEmit: vi.fn(),
}));

vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: mocks.stringEmit,
  voskCallEmit: mocks.voskCallEmit,
  voskModelEmit: mocks.voskModelEmit,
  voskTimbreEmit: mocks.voskTimbreEmit,
}));

import { splitVoskCmd } from "../../src/cmd/splitSpace/splitVoskCmd";
import { flagState } from "../../src/state";

describe("splitVoskCmd", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    flagState.vosk = true;
    flagState.voskModel = "fr";
    flagState.voskTimbre = true;
  });

  it.each([
    ["EN", "en"],
    ["JA", "ja"],
    ["FR", "fr"],
  ])("VOSK %s でモデルを切り替えて入力元へ通知する", (command, model) => {
    splitVoskCmd([command], ["string"], "source-id");

    expect(flagState.voskModel).toBe(model);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      `VOSK MODEL: ${command}`,
      true,
      "source-id",
    );
    expect(mocks.voskModelEmit).toHaveBeenCalledWith(model);
    expect(mocks.voskCallEmit).not.toHaveBeenCalled();
  });

  it("不正な引数ではモデルを変更せず通知もしない", () => {
    flagState.voskModel = "en";

    splitVoskCmd(["DE"], ["string"], "source-id");

    expect(flagState.voskModel).toBe("en");
    expect(mocks.stringEmit).not.toHaveBeenCalled();
    expect(mocks.voskCallEmit).not.toHaveBeenCalled();
    expect(mocks.voskModelEmit).not.toHaveBeenCalled();
  });

  it("既存の ON/OFF はモデルを変更せず voskCallEmit を呼ぶ", () => {
    splitVoskCmd(["OFF"], ["string"], "source-id");

    expect(flagState.vosk).toBe(false);
    expect(flagState.voskModel).toBe("fr");
    expect(mocks.voskCallEmit).toHaveBeenCalledTimes(1);
    expect(mocks.stringEmit).not.toHaveBeenCalled();
    expect(mocks.voskModelEmit).not.toHaveBeenCalled();
  });

  it("VOSK TIMBRE OFF / ON で加工を切り替えて入力元へ通知する", () => {
    splitVoskCmd(["TIMBRE", "OFF"], ["string", "string"], "source-id");

    expect(flagState.voskTimbre).toBe(false);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VOSK TIMBRE: OFF",
      true,
      "source-id",
    );
    expect(mocks.voskTimbreEmit).toHaveBeenCalledWith(false);
    expect(mocks.voskCallEmit).not.toHaveBeenCalled();

    vi.clearAllMocks();
    splitVoskCmd(["TIMBRE", "ON"], ["string", "string"], "source-id");

    expect(flagState.voskTimbre).toBe(true);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VOSK TIMBRE: ON",
      true,
      "source-id",
    );
    expect(mocks.voskTimbreEmit).toHaveBeenCalledWith(true);
  });

  it("引数なしの VOSK TIMBRE は現在値をトグルする", () => {
    flagState.voskTimbre = true;
    splitVoskCmd(["TIMBRE"], ["string"], "source-id");

    expect(flagState.voskTimbre).toBe(false);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VOSK TIMBRE: OFF",
      true,
      "source-id",
    );
    expect(mocks.voskTimbreEmit).toHaveBeenCalledWith(false);

    vi.clearAllMocks();
    splitVoskCmd(["TIMBRE"], ["string"], "source-id");

    expect(flagState.voskTimbre).toBe(true);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VOSK TIMBRE: ON",
      true,
      "source-id",
    );
    expect(mocks.voskTimbreEmit).toHaveBeenCalledWith(true);
  });

  it("VOSK TIMBRE の不正な引数では何も変更しない", () => {
    flagState.voskTimbre = true;
    splitVoskCmd(["TIMBRE", "MAYBE"], ["string", "string"], "source-id");

    expect(flagState.voskTimbre).toBe(true);
    expect(mocks.stringEmit).not.toHaveBeenCalled();
    expect(mocks.voskTimbreEmit).not.toHaveBeenCalled();
    expect(mocks.voskCallEmit).not.toHaveBeenCalled();
  });
});
