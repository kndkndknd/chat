import { afterEach, describe, expect, test, vi } from "vitest";
import { contextState, gainState } from "../../src/state";
import {
  applyPlaybackRate,
  playRecording,
} from "../../src/mediaRecorder/playRecording";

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

type MockVideo = {
  playbackRate: number;
  preservesPitch: boolean;
  webkitPreservesPitch: boolean;
  mozPreservesPitch: boolean;
  src: string;
  muted: boolean;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
};

const makeMockVideo = (playImpl?: () => Promise<void>): MockVideo => ({
  playbackRate: 1,
  preservesPitch: true,
  webkitPreservesPitch: true,
  mozPreservesPitch: true,
  src: "",
  muted: false,
  play: vi.fn(playImpl ?? (() => Promise.resolve())),
  pause: vi.fn(),
  addEventListener: vi.fn(),
});

const setupPlayRecordingDom = (video: MockVideo) => {
  const ctx2d = { clearRect: vi.fn(), drawImage: vi.fn() };
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const audioContext = {
    createMediaElementSource: vi.fn(() => source),
  };
  contextState.audioContext = audioContext as unknown as AudioContext;
  gainState.chatGain = { id: "chatGain" } as unknown as GainNode;
  vi.stubGlobal("document", {
    getElementById: vi.fn(() => ({ getContext: () => ctx2d })),
    createElement: vi.fn(() => video),
  });
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => "blob:test"),
    revokeObjectURL: vi.fn(),
  });
  return { ctx2d, source, audioContext };
};

const recordingData = {
  container: "webm",
  mimeType: "video/webm",
  blob: new ArrayBuffer(4),
};

describe("playRecording", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    contextState.audioContext = null;
    gainState.chatGain = null;
  });

  test("video をミュートせず WebAudio 経由で chatGain へ接続する", async () => {
    const video = makeMockVideo();
    const { source, audioContext } = setupPlayRecordingDom(video);

    const handle = playRecording(recordingData);

    expect(handle).not.toBeNull();
    expect(video.muted).toBe(false);
    expect(audioContext.createMediaElementSource).toHaveBeenCalledWith(video);
    expect(source.connect).toHaveBeenCalledWith(gainState.chatGain);
    expect(video.play).toHaveBeenCalledTimes(1);

    await Promise.resolve();
    handle?.stop();
    expect(source.disconnect).toHaveBeenCalled();
  });

  test("再生サンプルレートは src 代入後に playbackRate へ反映する", () => {
    const video = makeMockVideo();
    const events: string[] = [];
    let src = "";
    let playbackRate = 1;
    Object.defineProperty(video, "src", {
      configurable: true,
      get: () => src,
      set: (value: string) => {
        events.push("src");
        src = value;
      },
    });
    Object.defineProperty(video, "playbackRate", {
      configurable: true,
      get: () => playbackRate,
      set: (value: number) => {
        events.push(`playbackRate:${value}`);
        playbackRate = value;
      },
    });
    setupPlayRecordingDom(video);

    const handle = playRecording({ ...recordingData, sampleRate: 88200 });

    expect(events).toEqual(["src", "playbackRate:2"]);
    expect(video.preservesPitch).toBe(false);
    handle?.stop();
  });

  test("自動再生ブロック時は警告を出し muted で映像再生を再試行する", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const video = makeMockVideo();
    video.play
      .mockRejectedValueOnce(new Error("NotAllowedError"))
      .mockResolvedValueOnce(undefined);
    setupPlayRecordingDom(video);

    const handle = playRecording(recordingData);

    await vi.waitFor(() => {
      expect(video.play).toHaveBeenCalledTimes(2);
      expect(video.muted).toBe(true);
    });
    expect(warn).toHaveBeenCalledWith(
      "[playRecording] audio playback blocked; retrying muted:",
      expect.any(Error),
    );

    handle?.stop();
  });
});
