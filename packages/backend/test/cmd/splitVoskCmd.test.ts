import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stringEmit: vi.fn(),
  voskCallEmit: vi.fn(),
  voskModelEmit: vi.fn(),
}));

vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: mocks.stringEmit,
  voskCallEmit: mocks.voskCallEmit,
  voskModelEmit: mocks.voskModelEmit,
}));

import { splitVoskCmd } from "../../src/cmd/splitSpace/splitVoskCmd";
import { flagState } from "../../src/state";

describe("splitVoskCmd", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    flagState.vosk = true;
    flagState.voskModel = "fr";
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
});
