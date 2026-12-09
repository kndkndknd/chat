import { describe, expect, test } from "vitest";
import { isNoSoundPath } from "../src/nosound";

describe("isNoSoundPath", () => {
  test("/nosound を制御端末として判定する", () => {
    expect(isNoSoundPath("/nosound")).toBe(true);
  });

  test("末尾スラッシュや前方のパスも部分一致で判定する", () => {
    expect(isNoSoundPath("/nosound/")).toBe(true);
    expect(isNoSoundPath("/client/nosound")).toBe(true);
  });

  test("nosound を含まないパスは false", () => {
    expect(isNoSoundPath("/")).toBe(false);
    expect(isNoSoundPath("/noStream")).toBe(false);
  });
});
