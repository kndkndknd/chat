import { describe, expect, test } from "vitest";
import { applyConfigMessage } from "../src/configServer";

describe("applyConfigMessage", () => {
  test("config メッセージの指定フィールドだけ更新する", () => {
    const runtime = { language: "ja", temperature: 0.8, prompt: "" };

    expect(
      applyConfigMessage(
        JSON.stringify({ type: "config", language: "en", temperature: 0.2 }),
        runtime,
      ),
    ).toBe(true);
    expect(runtime).toEqual({ language: "en", temperature: 0.2, prompt: "" });

    expect(
      applyConfigMessage(
        JSON.stringify({ type: "config", prompt: "hello" }),
        runtime,
      ),
    ).toBe(true);
    expect(runtime.prompt).toBe("hello");
  });

  test("不正なメッセージや無関係な type は無視する", () => {
    const runtime = { language: "ja", temperature: 0.8, prompt: "" };
    expect(applyConfigMessage("not json", runtime)).toBe(false);
    expect(applyConfigMessage(JSON.stringify({ type: "other" }), runtime)).toBe(
      false,
    );
    expect(
      applyConfigMessage(
        JSON.stringify({ type: "config", temperature: "0.5" }),
        runtime,
      ),
    ).toBe(false);
    expect(runtime).toEqual({ language: "ja", temperature: 0.8, prompt: "" });
  });
});
