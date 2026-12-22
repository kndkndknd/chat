import { describe, expect, test } from "vitest";
import { loadSttConfig } from "../../src/stt/config";

describe("loadSttConfig", () => {
  test("既定は OFF・トークンなし", () => {
    expect(loadSttConfig({})).toEqual({
      enabledDefault: false,
      bridgeToken: null,
    });
  });

  test("STT_ENABLED_DEFAULT と STT_BRIDGE_TOKEN を読み込む", () => {
    expect(
      loadSttConfig({
        STT_ENABLED_DEFAULT: "true",
        STT_BRIDGE_TOKEN: " secret ",
      }),
    ).toEqual({
      enabledDefault: true,
      bridgeToken: "secret",
    });
    expect(loadSttConfig({ STT_ENABLED_DEFAULT: "1" }).enabledDefault).toBe(
      true,
    );
    expect(loadSttConfig({ STT_ENABLED_DEFAULT: "false" }).enabledDefault).toBe(
      false,
    );
    expect(loadSttConfig({ STT_ENABLED_DEFAULT: "invalid" }).enabledDefault).toBe(
      false,
    );
  });
});
