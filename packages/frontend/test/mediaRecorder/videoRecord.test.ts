import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  recordAll: vi.fn(),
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

const loadModule = async () => {
  vi.resetModules();
  return import("../../src/mediaRecorder/videoRecord");
};

const makeRecording = (size: number) => ({
  container: "webm" as const,
  mimeType: "video/webm",
  blob: new Blob([new Uint8Array(size)], { type: "video/webm" }),
});

const request = (overrides: Record<string, unknown> = {}) => ({
  sessionId: "s1",
  totalChunks: 10,
  minMs: 100,
  maxMs: 1500,
  ...overrides,
});

describe("mediaRecorder/videoRecord", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.socketState.socket = {
      isOpen: true,
      emit: vi.fn(),
    };
    mocks.streamState.stream = {} as MediaStream;
    mocks.recordAll.mockResolvedValue([makeRecording(4)]);
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("100〜1500ms の録画を 10 本作り、seq 順に送信して完了通知を出す", async () => {
    const mod = await loadModule();
    await mod.handleVideoRecordRequest(request());

    expect(mocks.recordAll).toHaveBeenCalledTimes(10);
    const emit = mocks.socketState.socket.emit;
    const uploadCalls = emit.mock.calls.filter(
      ([event]) => event === "videoRecordFromClient",
    );
    expect(uploadCalls).toHaveLength(10);
    uploadCalls.forEach(([, payload], index) => {
      expect(payload).toMatchObject({
        sessionId: "s1",
        seq: index,
        durationMs: 100,
        container: "webm",
        mimeType: "video/webm",
      });
      expect(payload.blob).toBeInstanceOf(ArrayBuffer);
      expect(payload.blob.byteLength).toBe(4);
    });
    expect(emit).toHaveBeenLastCalledWith("videoRecordDoneFromClient", {
      sessionId: "s1",
      reason: "completed",
    });
  });

  test("録画長は 100〜1500ms の範囲で選ばれ、Math.random で上限にもなる", async () => {
    const mod = await loadModule();
    vi.mocked(Math.random).mockReturnValue(0.9999);
    await mod.handleVideoRecordRequest(request({ totalChunks: 1 }));

    expect(mocks.recordAll).toHaveBeenCalledWith(
      mocks.streamState.stream,
      1500,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  test("空の録画は再試行し、同じ seq で送信する", async () => {
    const mod = await loadModule();
    mocks.recordAll
      .mockResolvedValueOnce([makeRecording(0)])
      .mockResolvedValueOnce([makeRecording(4)]);

    await mod.handleVideoRecordRequest(request({ totalChunks: 1 }));

    expect(mocks.recordAll).toHaveBeenCalledTimes(2);
    expect(
      mocks.socketState.socket.emit.mock.calls.filter(
        ([event]) => event === "videoRecordFromClient",
      ),
    ).toHaveLength(1);
    expect(mocks.socketState.socket.emit).toHaveBeenLastCalledWith(
      "videoRecordDoneFromClient",
      { sessionId: "s1", reason: "completed" },
    );
  });

  test("空の録画が続いた場合はエラー完了を送る", async () => {
    const mod = await loadModule();
    mocks.recordAll.mockResolvedValue([makeRecording(0)]);

    await mod.handleVideoRecordRequest(request());

    expect(mocks.recordAll).toHaveBeenCalledTimes(3);
    expect(mocks.socketState.socket.emit).toHaveBeenLastCalledWith(
      "videoRecordDoneFromClient",
      { sessionId: "s1", reason: "error" },
    );
  });

  test("録画エラー時はエラー完了を送る", async () => {
    const mod = await loadModule();
    mocks.recordAll.mockRejectedValue(new Error("record failed"));

    await mod.handleVideoRecordRequest(request());

    expect(mocks.socketState.socket.emit).toHaveBeenCalledTimes(1);
    expect(mocks.socketState.socket.emit).toHaveBeenCalledWith(
      "videoRecordDoneFromClient",
      { sessionId: "s1", reason: "error" },
    );
  });

  test("ストリーム未準備ならエラー完了を送る", async () => {
    const mod = await loadModule();
    mocks.streamState.stream = null;

    await mod.handleVideoRecordRequest(request());

    expect(mocks.recordAll).not.toHaveBeenCalled();
    expect(mocks.socketState.socket.emit).toHaveBeenCalledWith(
      "videoRecordDoneFromClient",
      { sessionId: "s1", reason: "error" },
    );
  });

  test("stopVideoRecord は録画中の MediaRecorder を中断し、送信も完了通知もしない", async () => {
    const mod = await loadModule();
    let capturedSignal: AbortSignal | undefined;
    mocks.recordAll.mockImplementation(
      (_stream: MediaStream, _duration: number, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          capturedSignal = options.signal;
          options.signal.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    );

    const pending = mod.handleVideoRecordRequest(request());
    await vi.waitFor(() => expect(capturedSignal).toBeDefined());

    mod.stopVideoRecord();
    await pending;

    expect(capturedSignal?.aborted).toBe(true);
    expect(mocks.socketState.socket.emit).not.toHaveBeenCalled();
  });

  test("stop 後は同じセッションの要求を無視し、不正な要求も無視する", async () => {
    const mod = await loadModule();
    let capturedSignal: AbortSignal | undefined;
    mocks.recordAll.mockImplementationOnce(
      (_stream: MediaStream, _duration: number, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          capturedSignal = options.signal;
          options.signal.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    );
    const pending = mod.handleVideoRecordRequest(request());
    await vi.waitFor(() => expect(capturedSignal).toBeDefined());
    mod.stopVideoRecord();
    await pending;
    expect(mocks.recordAll).toHaveBeenCalledTimes(1);

    await mod.handleVideoRecordRequest(request());
    await mod.handleVideoRecordRequest({ ...request(), sessionId: "" });
    expect(mocks.recordAll).toHaveBeenCalledTimes(1);
  });

  test("ソケットが閉じていたら録画を開始しない", async () => {
    const mod = await loadModule();
    mocks.socketState.socket.isOpen = false;

    await mod.handleVideoRecordRequest(request());

    expect(mocks.recordAll).not.toHaveBeenCalled();
    expect(mocks.socketState.socket.emit).not.toHaveBeenCalled();
  });

  test("録画ループ実行中の再要求は無視する", async () => {
    const mod = await loadModule();
    let resolveRecord!: (value: unknown) => void;
    mocks.recordAll.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRecord = resolve;
        }),
    );

    const first = mod.handleVideoRecordRequest(request({ totalChunks: 1 }));
    await mod.handleVideoRecordRequest(request({ sessionId: "s2", totalChunks: 1 }));
    resolveRecord([makeRecording(4)]);
    await first;

    expect(mocks.recordAll).toHaveBeenCalledTimes(1);
    expect(mocks.socketState.socket.emit).toHaveBeenCalledWith(
      "videoRecordFromClient",
      expect.objectContaining({ sessionId: "s1", seq: 0 }),
    );
  });
});
