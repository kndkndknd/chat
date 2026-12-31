import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { contextState, gainState } from "../../src/state";
import {
  applyPlaybackRate,
  playRecording,
} from "../../src/mediaRecorder/playRecording";

const tileMocks = vi.hoisted(() => ({
  drawTileFrame: vi.fn(),
  clearTile: vi.fn(),
}));

vi.mock("../../src/canvasEvent/tile", () => ({
  drawTileFrame: tileMocks.drawTileFrame,
  clearTile: tileMocks.clearTile,
}));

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
    applyPlaybackRate(slow as unknown as HTMLVideoElement, 1000);
    expect(slow.playbackRate).toBeCloseTo(4000 / 44100);

    const fast = makeVideo();
    applyPlaybackRate(fast as unknown as HTMLVideoElement, 192000);
    expect(fast.playbackRate).toBe(3);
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
  videoWidth: number;
  videoHeight: number;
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
  videoWidth: 160,
  videoHeight: 90,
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
  beforeEach(() => {
    vi.clearAllMocks();
  });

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

  test("play 待機中に stop されたら reject 後も再生を再試行しない", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let rejectPlay!: (error: Error) => void;
    const video = makeMockVideo(
      () =>
        new Promise<void>((_, reject) => {
          rejectPlay = reject;
        }),
    );
    const { source } = setupPlayRecordingDom(video);

    const handle = playRecording(recordingData);
    handle?.stop();
    rejectPlay(new Error("AbortError"));
    await Promise.resolve();
    await Promise.resolve();

    expect(video.play).toHaveBeenCalledTimes(1);
    expect(video.muted).toBe(false);
    expect(source.disconnect).toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  test("audio:false はミュートして WebAudio に接続しない", () => {
    const video = makeMockVideo();
    const { source, audioContext } = setupPlayRecordingDom(video);

    const handle = playRecording({ ...recordingData, audio: false });

    expect(handle).not.toBeNull();
    expect(video.muted).toBe(true);
    expect(audioContext.createMediaElementSource).not.toHaveBeenCalled();
    expect(source.connect).not.toHaveBeenCalled();

    handle?.stop();
  });

  test("tile 指定時は drawTileFrame で描画し、終了時に clearTile する", () => {
    const video = makeMockVideo();
    setupPlayRecordingDom(video);
    const listeners: Record<string, () => void> = {};
    video.addEventListener.mockImplementation(
      (type: string, callback: () => void) => {
        listeners[type] = callback;
      },
    );
    let rafCallback: FrameRequestCallback | null = null;
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        rafCallback = callback;
        return 1;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const tile = {
      key: "VIDEOCHAT",
      position: { top: 1, left: 2, width: 30, height: 40 },
    };
    const handle = playRecording({ ...recordingData, tile });

    expect(handle).not.toBeNull();
    listeners.loadedmetadata?.();
    rafCallback?.(0);

    expect(tileMocks.drawTileFrame).toHaveBeenCalledWith(
      video,
      tile.position,
      tile.key,
    );

    handle?.stop();
    expect(tileMocks.clearTile).toHaveBeenCalledWith(tile.key);
  });

  test("ended / error イベントで onEnded を一度だけ呼び、stop では呼ばない", () => {
    const video = makeMockVideo();
    setupPlayRecordingDom(video);
    const listeners: Record<string, () => void> = {};
    video.addEventListener.mockImplementation(
      (type: string, callback: () => void) => {
        listeners[type] = callback;
      },
    );
    const onEnded = vi.fn();

    const handle = playRecording({ ...recordingData, onEnded });
    listeners.ended?.();
    listeners.error?.();
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(onEnded).toHaveBeenCalledWith("ended");
    handle?.stop();
    expect(onEnded).toHaveBeenCalledTimes(1);

    const onError = vi.fn();
    const video2 = makeMockVideo();
    setupPlayRecordingDom(video2);
    const listeners2: Record<string, () => void> = {};
    video2.addEventListener.mockImplementation(
      (type: string, callback: () => void) => {
        listeners2[type] = callback;
      },
    );
    const handle2 = playRecording({ ...recordingData, onEnded: onError });
    listeners2.error?.();
    expect(onError).toHaveBeenCalledWith("error");

    const onStop = vi.fn();
    const video3 = makeMockVideo();
    setupPlayRecordingDom(video3);
    const listeners3: Record<string, () => void> = {};
    video3.addEventListener.mockImplementation(
      (type: string, callback: () => void) => {
        listeners3[type] = callback;
      },
    );
    const handle3 = playRecording({ ...recordingData, onEnded: onStop });
    handle3?.stop();
    listeners3.ended?.();
    expect(onStop).not.toHaveBeenCalled();
    handle2?.stop();
  });

  test("play の再試行も失敗したら onEnded を error で呼ぶ", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const video = makeMockVideo();
    video.play
      .mockRejectedValueOnce(new Error("NotAllowedError"))
      .mockRejectedValueOnce(new Error("play failed"));
    setupPlayRecordingDom(video);
    const onEnded = vi.fn();

    playRecording({ ...recordingData, onEnded });

    await vi.waitFor(() => {
      expect(onEnded).toHaveBeenCalledWith("error");
    });
    expect(onEnded).toHaveBeenCalledTimes(1);
  });
});
