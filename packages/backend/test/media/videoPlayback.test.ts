import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const queue: any[] = [];
  return {
    emit: vi.fn(),
    mirrorEmit: vi.fn(),
    stopEmit: vi.fn(),
    tileMeta: vi.fn((source: string) => ({
      tile: true as const,
      key: source,
      position: { top: 10, left: 20, width: 30, height: 40 },
    })),
    sampleRate: 44100,
    getLength: vi.fn(async () => queue.length),
    shift: vi.fn(async () => queue.shift() ?? null),
    requeue: vi.fn(async (chunk: any) => {
      queue.push(chunk);
    }),
    clientState: {
      client: {} as Record<
        string,
        { projection?: boolean; tab5?: boolean; stream?: boolean }
      >,
    },
    queue,
  };
});

vi.mock("../../src/socket/ioEmit", () => ({
  videoPlaybackEmit: mocks.emit,
  videoPlaybackMirrorEmit: mocks.mirrorEmit,
  videoPlaybackStopEmit: mocks.stopEmit,
}));
vi.mock("../../src/clientSetting/tileLayout", () => ({
  tileMeta: mocks.tileMeta,
}));
vi.mock("../../src/media/videoChat", () => ({
  getVideoChatPlaybackSampleRate: () => mocks.sampleRate,
}));
vi.mock("../../src/redis/videoRecordRedis", () => ({
  getVideoRecordQueueLength: mocks.getLength,
  shiftVideoRecordChunk: mocks.shift,
  requeueVideoRecordChunk: mocks.requeue,
}));
vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
}));

const mocksQueue = mocks.queue;

const makeChunk = (id: string, durationMs = 500) => ({
  id,
  container: "webm" as const,
  mimeType: "video/webm",
  blob: new Uint8Array([1, 2]).buffer,
  from: "recorder",
  createdAt: 1,
  durationMs,
});

const loadModule = async () => {
  vi.resetModules();
  return import("../../src/media/videoPlayback");
};

describe("media/videoPlayback", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mocksQueue.length = 0;
    mocks.sampleRate = 44100;
    mocks.clientState.client = {
      a: { projection: false, stream: true },
      b: { projection: false, stream: true },
      c: { projection: false, stream: true },
      tab5: { projection: false, tab5: true },
    };
    const { setProjectMode } = await import("../../src/project/projectMode");
    setProjectMode(false);
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  afterEach(async () => {
    const { setProjectMode } = await import("../../src/project/projectMode");
    setProjectMode(false);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("キューが空なら開始しても終了する", async () => {
    const mod = await loadModule();
    expect(await mod.startVideoPlayback()).toBe(false);
    expect(mod.isVideoPlaybackActive()).toBe(false);
    expect(mocks.emit).not.toHaveBeenCalled();
  });

  test("登録クライアント全員から一様ランダムに選び、再生終了で次へ進む", async () => {
    const mod = await loadModule();
    mocksQueue.push(makeChunk("c1"), makeChunk("c2"));

    expect(await mod.startVideoPlayback()).toBe(true);
    expect(mocks.emit).toHaveBeenCalledTimes(1);
    const first = mocks.emit.mock.calls[0];
    const playbackId = first[1].playbackId;
    expect(["a", "b", "c"]).toContain(first[0]);
    expect(first[1]).toMatchObject({
      chunkId: "c1",
      sampleRate: 44100,
      clip: expect.objectContaining({ id: "c1" }),
    });

    // 実行中の再入力は無視する
    expect(await mod.startVideoPlayback()).toBe(false);
    expect(mocks.emit).toHaveBeenCalledTimes(1);

    // 送信先でない端末の終了通知は無視する
    await mod.handleVideoPlaybackEnd(
      { playbackId, chunkId: "c1", reason: "ended" },
      "other",
    );
    expect(mocks.emit).toHaveBeenCalledTimes(1);

    await mod.handleVideoPlaybackEnd(
      { playbackId, chunkId: "c1", reason: "ended" },
      first[0],
    );

    // 正常終了したチャンクは末尾へ戻され、次のチャンクが送られる
    expect(mocksQueue.map((chunk) => chunk.id)).toEqual(["c1"]);
    expect(mocks.emit).toHaveBeenCalledTimes(2);
    expect(mocks.emit.mock.calls[1][1].chunkId).toBe("c2");
  });

  test("再生エラー・切断・タイムアウトはチャンクを破棄し、空なら終了する", async () => {
    const mod = await loadModule();

    // error
    mocksQueue.push(makeChunk("c1"));
    await mod.startVideoPlayback();
    const playbackId = mocks.emit.mock.calls[0][1].playbackId;
    await mod.handleVideoPlaybackEnd(
      { playbackId, chunkId: "c1", reason: "error" },
      mocks.emit.mock.calls[0][0],
    );
    expect(mocks.requeue).not.toHaveBeenCalled();
    expect(mod.isVideoPlaybackActive()).toBe(false);

    // disconnect
    mocks.emit.mockClear();
    mocksQueue.push(makeChunk("c2"));
    await mod.startVideoPlayback();
    const target = mocks.emit.mock.calls[0][0];
    await mod.handleVideoPlaybackClientDisconnect(target);
    expect(mod.isVideoPlaybackActive()).toBe(false);
    expect(mocksQueue).toHaveLength(0);

    // timeout
    vi.useFakeTimers();
    mocks.emit.mockClear();
    mocksQueue.push(makeChunk("c3", 500));
    await mod.startVideoPlayback();
    expect(mod.isVideoPlaybackActive()).toBe(true);
    const timeoutMs = mod.calculatePlaybackTimeoutMs(500, 44100);
    expect(timeoutMs).toBe(5500);
    await vi.advanceTimersByTimeAsync(timeoutMs + 1);
    await mod.resumeVideoPlaybackIfPending();
    expect(mocks.requeue).not.toHaveBeenCalled();
    expect(mod.isVideoPlaybackActive()).toBe(false);
  });

  test("stop は再生を止めてチャンクを末尾へ戻し、遅延した終了通知を無視する", async () => {
    const mod = await loadModule();
    mocksQueue.push(makeChunk("c1"), makeChunk("c2"));
    await mod.startVideoPlayback();
    const playbackId = mocks.emit.mock.calls[0][1].playbackId;
    const target = mocks.emit.mock.calls[0][0];

    mod.stopVideoPlayback();
    expect(mocks.stopEmit).toHaveBeenCalledTimes(1);
    expect(mod.isVideoPlaybackActive()).toBe(false);
    // 停止処理の直列キューを流す
    await mod.resumeVideoPlaybackIfPending();
    expect(mocksQueue.map((chunk) => chunk.id)).toEqual(["c2", "c1"]);

    await mod.handleVideoPlaybackEnd(
      { playbackId, chunkId: "c1", reason: "ended" },
      target,
    );
    expect(mocks.emit).toHaveBeenCalledTimes(1);

    // 停止後は同じセッションで再開始できる
    mocks.emit.mockClear();
    expect(await mod.startVideoPlayback()).toBe(true);
    expect(mocks.emit).toHaveBeenCalledTimes(1);
  });

  test("PROJECT ON・0.3倍速以上は通常端末で再生し、project 端末へ映像のみ TILE ミラーを送る", async () => {
    mocks.clientState.client = {
      p1: { projection: true },
      p2: { projection: true },
      n1: { projection: false },
      n2: { projection: false },
    };
    mocksQueue.push(makeChunk("c1"));
    const mod = await loadModule();
    const { setProjectMode } = await import("../../src/project/projectMode");
    setProjectMode(true);

    await mod.startVideoPlayback();

    const main = mocks.emit.mock.calls[0];
    expect(["n1", "n2"]).toContain(main[0]);
    expect(main[1]).not.toHaveProperty("tile");
    expect(mocks.mirrorEmit).toHaveBeenCalledTimes(2);
    for (const id of ["p1", "p2"]) {
      expect(mocks.mirrorEmit).toHaveBeenCalledWith(id, {
        playbackId: main[1].playbackId,
        chunkId: "c1",
        clip: expect.objectContaining({ id: "c1" }),
        sampleRate: 44100,
        tile: true,
        key: "VIDEOPLAYBACK",
        position: { top: 10, left: 20, width: 30, height: 40 },
      });
    }
  });

  test("PROJECT ON・0.3倍速未満は project 端末で TILE 再生し、他 project は TILE ミラー、通常側1台は全画面ミラー", async () => {
    mocks.clientState.client = {
      p1: { projection: true },
      p2: { projection: true },
      n1: { projection: false },
      n2: { projection: false },
    };
    mocks.sampleRate = 11025;
    mocksQueue.push(makeChunk("c1"));
    const mod = await loadModule();
    const { setProjectMode } = await import("../../src/project/projectMode");
    setProjectMode(true);

    await mod.startVideoPlayback();

    const main = mocks.emit.mock.calls[0];
    expect(["p1", "p2"]).toContain(main[0]);
    expect(main[1]).toMatchObject({
      sampleRate: 11025,
      tile: true,
      key: "VIDEOPLAYBACK",
    });
    expect(mocks.mirrorEmit).toHaveBeenCalledTimes(2);
    const mirrorTargets = mocks.mirrorEmit.mock.calls.map((call) => call[0]);
    expect(mirrorTargets).toHaveLength(2);
    // 他 project 端末は TILE、通常側は tile なしの全画面
    const tileMirrors = mocks.mirrorEmit.mock.calls.filter(
      (call) => call[1].tile === true,
    );
    const fullMirrors = mocks.mirrorEmit.mock.calls.filter(
      (call) => call[1].tile === undefined,
    );
    expect(tileMirrors).toHaveLength(1);
    expect(fullMirrors).toHaveLength(1);
    expect(["n1", "n2"]).toContain(fullMirrors[0][0]);
    expect(fullMirrors[0][1]).toMatchObject({ sampleRate: 11025 });
  });

  test("PROJECT ON で振り分け先の端末がいない場合はチャンクを取り出さず待機し、接続後に再開する", async () => {
    mocks.clientState.client = { p1: { projection: true } };
    mocksQueue.push(makeChunk("c1"));
    const mod = await loadModule();
    const { setProjectMode } = await import("../../src/project/projectMode");
    setProjectMode(true);

    expect(await mod.startVideoPlayback()).toBe(true);
    expect(mocks.shift).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mod.isVideoPlaybackActive()).toBe(true);

    mocks.clientState.client.n1 = { projection: false };
    await mod.resumeVideoPlaybackIfPending();
    expect(mocks.emit).toHaveBeenCalledTimes(1);
    expect(mocks.emit.mock.calls[0][0]).toBe("n1");
  });

  test("SAMPLERATE の VIDEOCHAT 実効値が再生データに載る", async () => {
    mocks.sampleRate = 88200;
    mocksQueue.push(makeChunk("c1"));
    const mod = await loadModule();
    await mod.startVideoPlayback();
    expect(mocks.emit.mock.calls[0][1].sampleRate).toBe(88200);
    expect(mod.calculatePlaybackTimeoutMs(500, 88200)).toBe(5250);
  });

  test("再生対象がいなければ開始しない", async () => {
    mocks.clientState.client = { tab5: { tab5: true } };
    mocksQueue.push(makeChunk("c1"));
    const mod = await loadModule();
    expect(await mod.startVideoPlayback()).toBe(false);
    expect(mocks.shift).not.toHaveBeenCalled();
  });
});
