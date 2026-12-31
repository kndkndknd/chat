import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  playRecording: vi.fn(),
  socketState: {
    socket: {
      isOpen: true,
      emit: vi.fn(),
    },
  },
}));

vi.mock("../../src/state", () => ({
  socketState: mocks.socketState,
}));
vi.mock("../../src/mediaRecorder/playRecording", () => ({
  playRecording: mocks.playRecording,
}));

const loadModule = async () => {
  vi.resetModules();
  return import("../../src/mediaRecorder/videoPlayback");
};

const clip = {
  id: "chunk-1",
  container: "webm" as const,
  mimeType: "video/webm",
  blob: new Uint8Array([1, 2, 3]).buffer,
  from: "recorder",
  createdAt: 1,
  durationMs: 500,
};

const mainData = (overrides: Record<string, unknown> = {}) => ({
  playbackId: "play-1",
  chunkId: "chunk-1",
  clip,
  sampleRate: 44100,
  ...overrides,
});

const tile = {
  tile: true,
  key: "VIDEOPLAYBACK",
  position: { top: 1, left: 2, width: 30, height: 40 },
};

describe("mediaRecorder/videoPlayback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.socketState.socket = { isOpen: true, emit: vi.fn() };
    mocks.playRecording.mockReturnValue({ stop: vi.fn() });
  });

  test("メイン再生は sampleRate と TILE を渡し、終了通知を一度だけ送る", async () => {
    const mod = await loadModule();
    mod.handleVideoPlayback(mainData({ sampleRate: 88200, ...tile }));

    expect(mocks.playRecording).toHaveBeenCalledWith({
      container: "webm",
      mimeType: "video/webm",
      blob: clip.blob,
      sampleRate: 88200,
      tile: { key: "VIDEOPLAYBACK", position: tile.position },
      onEnded: expect.any(Function),
    });

    const onEnded = mocks.playRecording.mock.calls[0][0].onEnded;
    onEnded("ended");
    onEnded("ended");

    expect(mocks.socketState.socket.emit).toHaveBeenCalledTimes(1);
    expect(mocks.socketState.socket.emit).toHaveBeenCalledWith(
      "videoPlaybackEndFromClient",
      { playbackId: "play-1", chunkId: "chunk-1", reason: "ended" },
    );
  });

  test("エラー終了は reason=error を送る", async () => {
    const mod = await loadModule();
    mod.handleVideoPlayback(mainData());

    mocks.playRecording.mock.calls[0][0].onEnded("error");

    expect(mocks.socketState.socket.emit).toHaveBeenCalledWith(
      "videoPlaybackEndFromClient",
      { playbackId: "play-1", chunkId: "chunk-1", reason: "error" },
    );
  });

  test("playRecording が null を返した場合はエラー終了を送る", async () => {
    mocks.playRecording.mockReturnValue(null);
    const mod = await loadModule();
    mod.handleVideoPlayback(mainData());

    expect(mocks.socketState.socket.emit).toHaveBeenCalledWith(
      "videoPlaybackEndFromClient",
      { playbackId: "play-1", chunkId: "chunk-1", reason: "error" },
    );
  });

  test("playRecording が例外を投げた場合もエラー終了を送る", async () => {
    mocks.playRecording.mockImplementation(() => {
      throw new Error("boom");
    });
    const mod = await loadModule();
    mod.handleVideoPlayback(mainData());

    expect(mocks.socketState.socket.emit).toHaveBeenCalledWith(
      "videoPlaybackEndFromClient",
      { playbackId: "play-1", chunkId: "chunk-1", reason: "error" },
    );
  });

  test("ミラー再生は audio:false で再生し、終了通知を送らない", async () => {
    const mod = await loadModule();
    mod.handleVideoPlaybackMirror(mainData({ sampleRate: 11025, ...tile }));

    expect(mocks.playRecording).toHaveBeenCalledWith({
      container: "webm",
      mimeType: "video/webm",
      blob: clip.blob,
      sampleRate: 11025,
      audio: false,
      tile: { key: "VIDEOPLAYBACK", position: tile.position },
    });
    expect(mocks.socketState.socket.emit).not.toHaveBeenCalled();
  });

  test("次のミラー・メイン再生は既存の再生を停止し、古い終了通知を無視する", async () => {
    const mod = await loadModule();
    const stopMain = vi.fn();
    const stopMirror = vi.fn();
    const stopSecondMain = vi.fn();
    mocks.playRecording
      .mockReturnValueOnce({ stop: stopMain })
      .mockReturnValueOnce({ stop: stopMirror })
      .mockReturnValueOnce({ stop: stopSecondMain });

    mod.handleVideoPlayback(mainData());
    const firstOnEnded = mocks.playRecording.mock.calls[0][0].onEnded;

    mod.handleVideoPlaybackMirror(mainData({ ...tile }));
    expect(stopMain).toHaveBeenCalledTimes(1);

    // 古いメインの終了通知は無視される
    firstOnEnded("ended");
    expect(mocks.socketState.socket.emit).not.toHaveBeenCalled();

    mod.handleVideoPlayback(mainData({ chunkId: "chunk-2" }));
    expect(stopMirror).toHaveBeenCalledTimes(1);
    expect(
      mocks.playRecording.mock.calls[2][0].onEnded,
    ).toEqual(expect.any(Function));
  });

  test("stopVideoPlayback は再生を止めて終了通知を送らず、同じ playbackId の以後の再生を無視する", async () => {
    const mod = await loadModule();
    const stopMain = vi.fn();
    mocks.playRecording.mockReturnValueOnce({ stop: stopMain });
    mod.handleVideoPlayback(mainData());
    const onEnded = mocks.playRecording.mock.calls[0][0].onEnded;

    mod.stopVideoPlayback();
    expect(stopMain).toHaveBeenCalledTimes(1);
    expect(mocks.socketState.socket.emit).not.toHaveBeenCalled();

    // stop 後に保留中のコールバックが呼ばれても送信しない
    onEnded("ended");
    expect(mocks.socketState.socket.emit).not.toHaveBeenCalled();

    mod.handleVideoPlayback(mainData());
    expect(mocks.playRecording).toHaveBeenCalledTimes(1);

    // 別セッションは再開できる
    mod.handleVideoPlayback(mainData({ playbackId: "play-2" }));
    expect(mocks.playRecording).toHaveBeenCalledTimes(2);
  });

  test("stop 後に別セッションが始まっても、古い playbackId は停止済みのまま無視する", async () => {
    const mod = await loadModule();
    mod.handleVideoPlayback(mainData());
    mod.stopVideoPlayback();
    mod.handleVideoPlayback(mainData({ playbackId: "play-2" }));
    const callsBefore = mocks.playRecording.mock.calls.length;

    mod.handleVideoPlayback(mainData({ playbackId: "play-1", chunkId: "x" }));
    expect(mocks.playRecording).toHaveBeenCalledTimes(callsBefore);
  });

  test("不正なデータは無視する", async () => {
    const mod = await loadModule();
    mod.handleVideoPlayback({ ...mainData(), playbackId: "" } as any);
    mod.handleVideoPlayback({ ...mainData(), clip: null } as any);
    expect(mocks.playRecording).not.toHaveBeenCalled();
  });
});
