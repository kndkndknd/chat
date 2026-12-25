import { describe, expect, test } from "vitest";
import { normalizeVideoChatSampleRate } from "../../src/media/videoChatSampleRate";

describe("normalizeVideoChatSampleRate", () => {
  test("有効範囲内の数値はそのまま返す", () => {
    expect(normalizeVideoChatSampleRate(44100)).toBe(44100);
    expect(normalizeVideoChatSampleRate(48000)).toBe(48000);
    expect(normalizeVideoChatSampleRate(192000)).toBe(192000);
  });

  test("未指定・不正値は undefined", () => {
    expect(normalizeVideoChatSampleRate(undefined)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(0)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(-1)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(Number.NaN)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(192001)).toBeUndefined();
    expect(normalizeVideoChatSampleRate("48000")).toBeUndefined();
  });
});
