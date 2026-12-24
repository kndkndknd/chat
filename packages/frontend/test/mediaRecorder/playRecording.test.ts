import { describe, expect, test, vi } from "vitest";
import { applyPlaybackRate } from "../../src/mediaRecorder/playRecording";

const makeVideo = () => ({
  playbackRate: 1,
  preservesPitch: true,
  webkitPreservesPitch: true,
  mozPreservesPitch: true,
});

describe("applyPlaybackRate", () => {
  test("88200Hz は 2 倍速・音程追従にする", () => {
    const video = makeVideo();
    applyPlaybackRate(video as unknown as HTMLVideoElement, 88200);

    expect(video.playbackRate).toBe(2);
    expect(video.preservesPitch).toBe(false);
    expect(video.webkitPreservesPitch).toBe(false);
    expect(video.mozPreservesPitch).toBe(false);
  });

  test("下限・上限へクランプする", () => {
    const slow = makeVideo();
    applyPlaybackRate(slow as unknown as HTMLVideoElement, 8000);
    expect(slow.playbackRate).toBe(0.25);

    const fast = makeVideo();
    applyPlaybackRate(fast as unknown as HTMLVideoElement, 192000);
    expect(fast.playbackRate).toBe(4);
  });

  test("未指定・正規レートは既定値のままにする", () => {
    const video = makeVideo();
    applyPlaybackRate(video as unknown as HTMLVideoElement);
    expect(video.playbackRate).toBe(1);
    expect(video.preservesPitch).toBe(true);

    applyPlaybackRate(video as unknown as HTMLVideoElement, 44100);
    expect(video.playbackRate).toBe(1);
    expect(video.preservesPitch).toBe(true);
  });

  test("playbackRate 設定失敗時は 1 倍速にフォールバックする", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let rate = 1;
    const video = {
      ...makeVideo(),
      get playbackRate() {
        return rate;
      },
      set playbackRate(value: number) {
        if (value !== 1) throw new Error("unsupported playbackRate");
        rate = value;
      },
    };

    applyPlaybackRate(video as unknown as HTMLVideoElement, 88200);

    expect(rate).toBe(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
