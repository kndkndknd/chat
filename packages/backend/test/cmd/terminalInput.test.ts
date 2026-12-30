import { PassThrough } from "stream";
import { beforeEach, describe, expect, test, vi } from "vitest";

const { charProcess } = vi.hoisted(() => ({
  charProcess: vi.fn((character: string, strings: string) =>
    character === "Enter" ? "" : strings + character,
  ),
}));

vi.mock("../../src/cmd/charProcess", () => ({ charProcess }));

import {
  TERMINAL_SOURCE_ID,
  normalizeTerminalChar,
  processTerminalLine,
  startTerminalInput,
} from "../../src/cmd/terminalInput";

describe("terminalInput", () => {
  beforeEach(() => {
    charProcess.mockClear();
  });

  test("小文字を大文字化し、記号や日本語はそのまま", () => {
    expect(normalizeTerminalChar("a")).toBe("A");
    expect(normalizeTerminalChar("z")).toBe("Z");
    expect(normalizeTerminalChar("ａ")).toBe("Ａ");
    expect(normalizeTerminalChar("7")).toBe("7");
    expect(normalizeTerminalChar("_")).toBe("_");
    expect(normalizeTerminalChar(" ")).toBe(" ");
    expect(normalizeTerminalChar(",")).toBe(",");
    expect(normalizeTerminalChar("こ")).toBe("こ");
  });

  test("1 文字ずつ charProcess に渡し、最後に Enter を渡す", () => {
    processTerminalLine("chat in 0,1");

    expect(charProcess).toHaveBeenCalledTimes(12);
    expect(charProcess).toHaveBeenNthCalledWith(
      1,
      "C",
      "",
      TERMINAL_SOURCE_ID,
    );
    expect(charProcess).toHaveBeenLastCalledWith(
      "Enter",
      "CHAT IN 0,1",
      TERMINAL_SOURCE_ID,
    );
  });

  test("改行区切りで入力を受け付け、Enter 相当を実行する", async () => {
    const input = new PassThrough();
    const rl = startTerminalInput(input);
    const waitLine = new Promise<void>((resolve) => {
      rl.once("line", () => resolve());
    });

    input.write("playback\r\n");
    await waitLine;

    expect(charProcess).toHaveBeenLastCalledWith(
      "Enter",
      "PLAYBACK",
      TERMINAL_SOURCE_ID,
    );
    rl.close();
  });
});
