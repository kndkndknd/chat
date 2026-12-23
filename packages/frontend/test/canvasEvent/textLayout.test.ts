import { describe, expect, test } from "vitest";
import {
  getTextAnchor,
  layoutMultilineText,
  visualLength,
} from "../../src/canvasEvent/textLayout";

describe("textLayout", () => {
  test("visualLength は全角を2として数える", () => {
    expect(visualLength("ABC")).toBe(3);
    expect(visualLength("あ")).toBe(2);
    expect(visualLength("Aあ")).toBe(3);
  });

  test("明示的な改行を維持する", () => {
    const layout = layoutMultilineText("FIRST\nSECOND\nTHIRD", 1920, 1080);
    expect(layout.lines).toEqual(["FIRST", "SECOND", "THIRD"]);
    expect(layout.fontSize).toBeGreaterThan(0);
  });

  test("長い行は単語単位で折り返す", () => {
    const words = Array.from({ length: 20 }, (_, i) => `WORD${i}`).join(" ");
    const layout = layoutMultilineText(words, 1920, 1080);
    expect(layout.lines.length).toBeGreaterThan(1);
    for (const line of layout.lines) {
      expect(visualLength(line)).toBeLessThanOrEqual(64);
    }
    expect(layout.lines.join(" ")).toBe(words);
  });

  test("行数が多いほどフォントサイズを小さくする", () => {
    const few = layoutMultilineText("A\nB", 1920, 1080);
    const many = layoutMultilineText(
      Array.from({ length: 30 }, () => "LINE").join("\n"),
      1920,
      1080,
    );
    expect(many.lines.length).toBe(30);
    expect(many.fontSize).toBeLessThan(few.fontSize);
    expect(many.fontSize).toBeGreaterThan(0);
  });

  test("空行を保持する", () => {
    const layout = layoutMultilineText("A\n\nB", 1920, 1080);
    expect(layout.lines).toEqual(["A", "", "B"]);
  });

  test("align=left は左余白付きで左詰め、既定は中央配置", () => {
    expect(getTextAnchor(1920, "left")).toEqual({
      x: 96,
      textAlign: "left",
    });
    expect(getTextAnchor(1920)).toEqual({
      x: 960,
      textAlign: "center",
    });
    expect(getTextAnchor(1920, "center")).toEqual({
      x: 960,
      textAlign: "center",
    });
  });
});
