import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requestEmit: vi.fn(),
  stopEmit: vi.fn(),
  clearQueue: vi.fn(async () => {}),
  pushClip: vi.fn(async () => {}),
  shiftClip: vi.fn(async () => null),
  unshiftClip: vi.fn(async () => {}),
  clientState: { client: {} as Record<string, { stream?: boolean }> },
}));

vi.mock("../../src/socket/ioEmit", () => ({
  videoChatRequestEmit: mocks.requestEmit,
  videoChatStopEmit: mocks.stopEmit,
}));
vi.mock("../../src/redis/videoChatRedis", () => ({
  clearVideoChatQueue: mocks.clearQueue,
  pushVideoChatClip: mocks.pushClip,
  shiftVideoChatClip: mocks.shiftClip,
  unshiftVideoChatClip: mocks.unshiftClip,
}));
vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
}));

const loadModule = async () => {
  vi.resetModules();
  return import("../../src/media/videoChat");
};

const clip = {
  container: "webm" as const,
  mimeType: "video/webm",
  blob: new Uint8Array([1, 2]).buffer,
  from: "a",
};

describe("media/videoChat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clientState.client = {
      a: { stream: true },
      b: { stream: false },
      c: { stream: true },
    };
    mocks.shiftClip.mockResolvedValue(null);
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  test("length は 300〜1000ms の整数", async () => {
    const mod = await loadModule();
    const random = vi.mocked(Math.random);
    random.mockReturnValue(0);
    expect(mod.randomVideoChatLength()).toBe(300);
    random.mockReturnValue(0.9999);
    expect(mod.randomVideoChatLength()).toBe(1000);
  });

  test("stream:true の端末だけを対象に開始し、初回は clip なしで送信する", async () => {
    const mod = await loadModule();
    const started = await mod.startVideoChat();

    expect(started).toBe(true);
    expect(mocks.clearQueue).toHaveBeenCalledTimes(1);
    expect(mocks.requestEmit).toHaveBeenCalledWith("a", {
      sessionId: expect.any(String),
      length: 300,
    });
    expect(mocks.requestEmit.mock.calls[0][1].clip).toBeUndefined();
  });

  test("stream:true の端末がいなければ開始しない", async () => {
    mocks.clientState.client = { b: { stream: false } };
    const mod = await loadModule();
    expect(await mod.startVideoChat()).toBe(false);
    expect(mocks.requestEmit).not.toHaveBeenCalled();
  });

  test("VIDEOCHAT 再入力 (toggle) で停止し、stop イベントとキュー削除を行う", async () => {
    const mod = await loadModule();
    await mod.startVideoChat();

    await mod.toggleVideoChat();

    expect(mocks.stopEmit).toHaveBeenCalledTimes(1);
    expect(mocks.clearQueue).toHaveBeenCalledTimes(2);
    // 停止後は同じセッションで再開始できる
    expect(await mod.startVideoChat()).toBe(true);
  });

  test("有効セッションのアップロードは保存・先頭取り出し後に対象端末へ送る", async () => {
    const mod = await loadModule();
    await mod.startVideoChat();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    mocks.shiftClip.mockResolvedValue(clip);

    await mod.handleVideoChatUpload(
      {
        sessionId,
        container: "webm",
        mimeType: "video/webm",
        blob: clip.blob,
        sampleRate: 48000,
      },
      "a",
    );

    expect(mocks.pushClip).toHaveBeenCalledWith(
      expect.objectContaining({
        container: "webm",
        mimeType: "video/webm",
        blob: clip.blob,
        sampleRate: 48000,
        from: "a",
      }),
    );
    expect(mocks.shiftClip).toHaveBeenCalledTimes(1);
    expect(mocks.requestEmit).toHaveBeenCalledTimes(2);
    expect(mocks.requestEmit).toHaveBeenLastCalledWith("a", {
      sessionId,
      length: 300,
      clip,
    });
  });

  test("不正な sampleRate は undefined に落として保存・中継する", async () => {
    const mod = await loadModule();
    await mod.startVideoChat();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    mocks.shiftClip.mockResolvedValue(clip);

    await mod.handleVideoChatUpload(
      {
        sessionId,
        container: "webm",
        mimeType: "video/webm",
        blob: clip.blob,
        sampleRate: 0,
      },
      "a",
    );

    expect(mocks.pushClip).toHaveBeenCalledTimes(1);
    expect(mocks.pushClip.mock.calls[0][0].sampleRate).toBeUndefined();
    expect(mocks.pushClip.mock.calls[0][0]).not.toHaveProperty("sampleRate");
  });

  test("旧・未開始セッションのアップロードは破棄する", async () => {
    const mod = await loadModule();
    await mod.handleVideoChatUpload(
      { sessionId: "old", container: "webm", mimeType: "video/webm", blob: clip.blob },
      "a",
    );
    expect(mocks.pushClip).not.toHaveBeenCalled();
    expect(mocks.requestEmit).not.toHaveBeenCalled();
  });

  test("対象端末がいなければ取り出した clip を先頭へ戻す", async () => {
    const mod = await loadModule();
    await mod.startVideoChat();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    mocks.shiftClip.mockResolvedValue(clip);
    mocks.clientState.client = {};

    await mod.handleVideoChatUpload(
      { sessionId, container: "webm", mimeType: "video/webm", blob: clip.blob },
      "a",
    );

    expect(mocks.unshiftClip).toHaveBeenCalledWith(clip);
    expect(mocks.requestEmit).toHaveBeenCalledTimes(1);
  });
});
