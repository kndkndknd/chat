import { describe, expect, test } from "vitest";
import {
  MAX_VIDEO_CHAT_SAMPLE_RATE,
  MIN_VIDEO_CHAT_SAMPLE_RATE,
  normalizeVideoChatSampleRate,
} from "../../src/media/videoChatSampleRate";

describe("normalizeVideoChatSampleRate", () => {
  test("有効範囲内の数値はそのまま返す", () => {
    expect(MIN_VIDEO_CHAT_SAMPLE_RATE).toBe(4000);
    expect(MAX_VIDEO_CHAT_SAMPLE_RATE).toBe(132300);
    expect(normalizeVideoChatSampleRate(4000)).toBe(4000);
    expect(normalizeVideoChatSampleRate(44100)).toBe(44100);
    expect(normalizeVideoChatSampleRate(48000)).toBe(48000);
    expect(normalizeVideoChatSampleRate(132300)).toBe(132300);
  });

  test("範囲外・未指定・不正値は undefined", () => {
    expect(normalizeVideoChatSampleRate(undefined)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(0)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(-1)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(3999)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(132301)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(192000)).toBeUndefined();
    expect(normalizeVideoChatSampleRate(Number.NaN)).toBeUndefined();
    expect(normalizeVideoChatSampleRate("48000")).toBeUndefined();
  });
});
