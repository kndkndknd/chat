import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stringEmit: vi.fn(),
  erasePrintEmit: vi.fn(),
  requestEmit: vi.fn(),
  stopEmit: vi.fn(),
  appendChunk: vi.fn(async () => {}),
  validateChunk: vi.fn(),
  clientState: {
    client: {} as Record<
      string,
      { stream?: boolean; tab5?: boolean }
    >,
  },
}));

vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: mocks.stringEmit,
  erasePrintEmit: mocks.erasePrintEmit,
  videoRecordRequestEmit: mocks.requestEmit,
  videoRecordStopEmit: mocks.stopEmit,
}));
vi.mock("../../src/redis/videoRecordRedis", () => ({
  appendVideoRecordChunk: mocks.appendChunk,
  validateVideoRecordChunk: mocks.validateChunk,
}));
vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
}));

const loadModule = async () => {
  vi.resetModules();
  return import("../../src/media/videoRecord");
};

const upload = (sessionId: string, seq: number, durationMs = 500) => ({
  sessionId,
  seq,
  durationMs,
  container: "webm" as const,
  mimeType: "video/webm",
  blob: new Uint8Array([1, 2, 3]).buffer,
});

describe("media/videoRecord", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clientState.client = {
      a: { stream: true },
      b: { stream: true },
      noStream: { stream: false },
      tab5: { stream: true, tab5: true },
    };
  });

  test("登録クライアント全員（Tab5・noStream を除く）へ 10 本の録画を依頼し、全端末へ VIDEORECORD を表示する", async () => {
    const mod = await loadModule();
    expect(mod.startVideoRecord()).toBe(true);
    expect(mod.isVideoRecordActive()).toBe(true);

    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    expect(sessionId).toEqual(expect.any(String));
    expect(mocks.requestEmit).toHaveBeenCalledTimes(2);
    expect(mocks.requestEmit).toHaveBeenCalledWith("a", {
      sessionId,
      totalChunks: 10,
      minMs: 100,
      maxMs: 1500,
    });
    expect(mocks.requestEmit).toHaveBeenCalledWith("b", {
      sessionId,
      totalChunks: 10,
      minMs: 100,
      maxMs: 1500,
    });
    expect(mocks.stringEmit).toHaveBeenCalledWith("VIDEORECORD", false);
  });

  test("対象がいなければ開始しない", async () => {
    mocks.clientState.client = { tab5: { stream: true, tab5: true } };
    const mod = await loadModule();
    expect(mod.startVideoRecord()).toBe(false);
    expect(mocks.requestEmit).not.toHaveBeenCalled();
  });

  test("実行中の再入力は無視する", async () => {
    const mod = await loadModule();
    expect(mod.startVideoRecord()).toBe(true);
    expect(mod.startVideoRecord()).toBe(false);
    expect(mocks.requestEmit).toHaveBeenCalledTimes(2);
  });

  test("正しい順序のアップロードを蓄積し、全端末へ表示を再送する", async () => {
    const mod = await loadModule();
    mod.startVideoRecord();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    mocks.stringEmit.mockClear();

    await mod.handleVideoRecordUpload(upload(sessionId, 0), "a");

    expect(mocks.appendChunk).toHaveBeenCalledWith(
      expect.objectContaining({
        id: expect.any(String),
        container: "webm",
        mimeType: "video/webm",
        from: "a",
        durationMs: 500,
        createdAt: expect.any(Number),
      }),
    );
    expect(mocks.stringEmit).toHaveBeenCalledWith("VIDEORECORD", false);
  });

  test("セッション不一致・対象外・重複/順序不正・範囲外 duration は破棄する", async () => {
    const mod = await loadModule();
    mod.startVideoRecord();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;

    await mod.handleVideoRecordUpload(upload("old-session", 0), "a");
    await mod.handleVideoRecordUpload(upload(sessionId, 0), "tab5");
    await mod.handleVideoRecordUpload(upload(sessionId, 1), "a");
    await mod.handleVideoRecordUpload(upload(sessionId, 0, 99), "a");
    await mod.handleVideoRecordUpload(upload(sessionId, 0, 1501), "a");
    expect(mocks.appendChunk).not.toHaveBeenCalled();

    await mod.handleVideoRecordUpload(upload(sessionId, 0), "a");
    await mod.handleVideoRecordUpload(upload(sessionId, 0), "a");
    expect(mocks.appendChunk).toHaveBeenCalledTimes(1);

    await mod.handleVideoRecordUpload(upload(sessionId, 1), "a");
    expect(mocks.appendChunk).toHaveBeenCalledTimes(2);
  });

  test("各端末 10 本で完了し、全端末完了後の再実行を受け付ける", async () => {
    const mod = await loadModule();
    mod.startVideoRecord();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;

    for (let seq = 0; seq < 10; seq++) {
      await mod.handleVideoRecordUpload(upload(sessionId, seq), "a");
      await mod.handleVideoRecordUpload(upload(sessionId, seq), "b");
    }
    expect(mocks.appendChunk).toHaveBeenCalledTimes(20);
    expect(mod.isVideoRecordActive()).toBe(false);
    expect(mocks.erasePrintEmit).toHaveBeenCalledTimes(1);

    // 10 本を超える送信は拒否される
    await mod.handleVideoRecordUpload(upload(sessionId, 10), "a");
    expect(mocks.appendChunk).toHaveBeenCalledTimes(20);

    mocks.requestEmit.mockClear();
    expect(mod.startVideoRecord()).toBe(true);
    expect(mocks.requestEmit).toHaveBeenCalledTimes(2);
  });

  test("done 通知でエラー端末を除外し、全員終了ならセッションを閉じる", async () => {
    const mod = await loadModule();
    mod.startVideoRecord();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;

    await mod.handleVideoRecordDone({ sessionId, reason: "error" }, "a");
    expect(mod.isVideoRecordActive()).toBe(true);
    expect(mocks.erasePrintEmit).not.toHaveBeenCalled();
    await mod.handleVideoRecordDone({ sessionId, reason: "error" }, "b");
    expect(mod.isVideoRecordActive()).toBe(false);
    expect(mocks.erasePrintEmit).toHaveBeenCalledTimes(1);
    await mod.handleVideoRecordUpload(upload(sessionId, 0), "a");
    expect(mocks.appendChunk).not.toHaveBeenCalled();
  });

  test("クライアント切断で対象から外し、全員いなくなればセッションを閉じる", async () => {
    const mod = await loadModule();
    mod.startVideoRecord();
    mod.handleVideoRecordClientDisconnect("a");
    expect(mod.isVideoRecordActive()).toBe(true);
    expect(mocks.erasePrintEmit).not.toHaveBeenCalled();
    mod.handleVideoRecordClientDisconnect("b");
    expect(mod.isVideoRecordActive()).toBe(false);
    expect(mocks.erasePrintEmit).toHaveBeenCalledTimes(1);
  });

  test("stopVideoRecord は stop イベントを送って表示を消し、キューは消さない", async () => {
    const mod = await loadModule();
    mod.startVideoRecord();
    mod.stopVideoRecord();
    expect(mocks.stopEmit).toHaveBeenCalledTimes(1);
    expect(mocks.erasePrintEmit).toHaveBeenCalledTimes(1);
    expect(mod.isVideoRecordActive()).toBe(false);
    mod.stopVideoRecord();
    expect(mocks.stopEmit).toHaveBeenCalledTimes(1);
    expect(mocks.erasePrintEmit).toHaveBeenCalledTimes(1);
  });
});
