import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  recordAll: vi.fn(),
  playRecording: vi.fn(),
  isPlayableRecording: vi.fn(),
  socketState: {
    socket: {
      isOpen: true,
      emit: vi.fn(),
    },
  },
  streamState: {
    stream: {} as MediaStream | null,
  },
}));

vi.mock("../../src/state", () => ({
  socketState: mocks.socketState,
  streamState: mocks.streamState,
}));
vi.mock("../../src/mediaRecorder/recorder", () => ({
  recordAll: mocks.recordAll,
}));
vi.mock("../../src/mediaRecorder/playRecording", () => ({
  playRecording: mocks.playRecording,
}));
vi.mock("../../src/mediaRecorder/playable", () => ({
  isPlayableRecording: mocks.isPlayableRecording,
}));

const loadModule = async () => {
  vi.resetModules();
  return import("../../src/mediaRecorder/videoChat");
};

const makeRecording = (
  size: number,
  container: "webm" | "ogg" = "webm",
  sampleRate?: number,
) => ({
  container,
  mimeType: container === "webm" ? "video/webm" : "video/ogg",
  blob: new Blob([new Uint8Array(size)], { type: "video/webm" }),
  ...(sampleRate !== undefined ? { sampleRate } : {}),
});

const clipData = {
  container: "webm",
  mimeType: "video/webm",
  blob: new Uint8Array([1, 2, 3]).buffer,
  sampleRate: 48000,
};

describe("mediaRecorder/videoChat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.socketState.socket = {
      isOpen: true,
      emit: vi.fn(),
    };
    mocks.streamState.stream = {} as MediaStream;
    mocks.isPlayableRecording.mockResolvedValue(true);
    mocks.playRecording.mockReturnValue({ stop: vi.fn() });
  });

  test("初回リクエストは指定 length で録画して videoChatFromClient を送る", async () => {
    const mod = await loadModule();
    const recording = makeRecording(4, "webm", 48000);
    mocks.recordAll.mockResolvedValue([recording]);

    await mod.handleVideoChatRequest({ sessionId: "s1", length: 450 });

    expect(mocks.playRecording).not.toHaveBeenCalled();
    expect(mocks.recordAll).toHaveBeenCalledWith(
      mocks.streamState.stream,
      450,
      { signal: expect.any(AbortSignal) },
    );
    expect(mocks.socketState.socket.emit).toHaveBeenCalledWith(
      "videoChatFromClient",
      {
        sessionId: "s1",
        container: "webm",
        mimeType: "video/webm",
        blob: expect.any(ArrayBuffer),
        sampleRate: 48000,
      },
    );
  });

  test("sampleRate 未取得の録画は sampleRate を undefined で送る", async () => {
    const mod = await loadModule();
    mocks.recordAll.mockResolvedValue([makeRecording(4)]);

    await mod.handleVideoChatRequest({ sessionId: "s1", length: 300 });

    expect(mocks.socketState.socket.emit).toHaveBeenCalledWith(
      "videoChatFromClient",
      expect.objectContaining({ sampleRate: undefined }),
    );
  });

  test("clip 付きリクエストは再生しながら録画する", async () => {
    const mod = await loadModule();
    mocks.recordAll.mockResolvedValue([makeRecording(4)]);

    const pending = mod.handleVideoChatRequest({
      sessionId: "s1",
      length: 300,
      clip: clipData,
    });

    expect(mocks.playRecording).toHaveBeenCalledWith(clipData);
    expect(mocks.recordAll).toHaveBeenCalledTimes(1);
    await pending;
  });

  test("空 Blob は最小長を上げて再試行し、次のリクエストにも反映する", async () => {
    const mod = await loadModule();
    mocks.recordAll
      .mockResolvedValueOnce([makeRecording(0)])
      .mockResolvedValueOnce([makeRecording(4)]);
    mocks.isPlayableRecording.mockImplementation(
      async (recording: { blob: Blob }) => recording.blob.size > 0,
    );

    await mod.handleVideoChatRequest({ sessionId: "s1", length: 300 });

    expect(mocks.recordAll).toHaveBeenNthCalledWith(
      1,
      mocks.streamState.stream,
      300,
      expect.any(Object),
    );
    expect(mocks.recordAll).toHaveBeenNthCalledWith(
      2,
      mocks.streamState.stream,
      400,
      expect.any(Object),
    );
    expect(mocks.socketState.socket.emit).toHaveBeenCalledTimes(1);

    // 学習した最小長 400 が次の length=300 にも適用される。
    await mod.handleVideoChatRequest({ sessionId: "s1", length: 300 });
    expect(mocks.recordAll).toHaveBeenNthCalledWith(
      3,
      mocks.streamState.stream,
      400,
      expect.any(Object),
    );
  });

  test("STOP で録画と再生を中断し、アップロードしない", async () => {
    const mod = await loadModule();
    const stopPlayback = vi.fn();
    mocks.playRecording.mockReturnValue({ stop: stopPlayback });
    mocks.recordAll.mockImplementation(
      (_stream: MediaStream, _length: number, options: {
        signal: AbortSignal;
      }) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        }),
    );

    const pending = mod.handleVideoChatRequest({
      sessionId: "s1",
      length: 300,
      clip: clipData,
    });
    await Promise.resolve();
    mod.stopVideoChat();
    await pending;

    expect(stopPlayback).toHaveBeenCalledTimes(1);
    expect(mocks.socketState.socket.emit).not.toHaveBeenCalled();

    // 停止済みセッションの遅延リクエストは無視する。
    mocks.recordAll.mockClear();
    await mod.handleVideoChatRequest({ sessionId: "s1", length: 300 });
    expect(mocks.recordAll).not.toHaveBeenCalled();
  });
});
