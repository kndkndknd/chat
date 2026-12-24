import { describe, expect, test } from "vitest";
import { resolveVideoChatPlaybackRate } from "../../src/mediaRecorder/playbackRate";

describe("resolveVideoChatPlaybackRate", () => {
  test("44100Hz を基準に速度を計算する", () => {
    expect(resolveVideoChatPlaybackRate(44100)).toBe(1);
    expect(resolveVideoChatPlaybackRate(22050)).toBe(0.5);
    expect(resolveVideoChatPlaybackRate(88200)).toBe(2);
    expect(resolveVideoChatPlaybackRate(48000)).toBeCloseTo(48000 / 44100);
  });

  test("0.25〜4.0 倍にクランプする", () => {
    expect(resolveVideoChatPlaybackRate(11025)).toBe(0.25);
    expect(resolveVideoChatPlaybackRate(8000)).toBe(0.25);
    expect(resolveVideoChatPlaybackRate(176400)).toBe(4);
    expect(resolveVideoChatPlaybackRate(192000)).toBe(4);
  });

  test("未指定・不正値は 1 倍速にする", () => {
    expect(resolveVideoChatPlaybackRate()).toBe(1);
    expect(resolveVideoChatPlaybackRate(0)).toBe(1);
    expect(resolveVideoChatPlaybackRate(-44100)).toBe(1);
    expect(resolveVideoChatPlaybackRate(Number.NaN)).toBe(1);
  });
});
