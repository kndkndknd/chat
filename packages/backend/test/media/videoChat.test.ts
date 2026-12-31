import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requestEmit: vi.fn(),
  mirrorEmit: vi.fn(),
  stopEmit: vi.fn(),
  tab5Emit: vi.fn(),
  webmToTab5Clip: vi.fn(async () => ({
    fps: 15,
    frames: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer,
    audio: new Uint8Array([1, 2, 3, 4]).buffer,
  })),
  tab5ClipToWebm: vi.fn(async () => ({
    blob: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]).buffer,
    mimeType: "video/webm;codecs=vp9,opus",
  })),
  clearQueue: vi.fn(async () => {}),
  pushClip: vi.fn(async () => {}),
  shiftClip: vi.fn(async () => null),
  unshiftClip: vi.fn(async () => {}),
  tileMeta: vi.fn((source: string) => ({
    tile: true as const,
    key: source,
    position: { top: 10, left: 20, width: 30, height: 40 },
  })),
  clientState: {
    client: {} as Record<
      string,
      {
        stream?: boolean;
        videoChatTarget?: boolean;
        projection?: boolean;
        tab5?: boolean;
      }
    >,
  },
  sampleRateState: {
    sampleRate: { VIDEOCHAT: 44100 } as Record<string, number>,
    randomrate: { VIDEOCHAT: false } as Record<string, boolean>,
    randomraterange: {
      VIDEOCHAT: { min: 4000, max: 132300 },
    } as Record<string, { min: number; max: number }>,
    randomratemode: "random",
    randomratenote: {} as Record<string, boolean>,
  },
  videoChatState: {
    lengthRange: { minMs: 300, maxMs: 1000 },
    inIndices: [] as number[],
    outIndices: [] as number[],
  },
}));

vi.mock("../../src/socket/ioEmit", () => ({
  videoChatRequestEmit: mocks.requestEmit,
  videoChatMirrorEmit: mocks.mirrorEmit,
  videoChatStopEmit: mocks.stopEmit,
  videoChatTab5Emit: mocks.tab5Emit,
}));
vi.mock("../../src/media/videoChatFfmpeg", () => ({
  TAB5_VIDEO_FPS: 15,
  webmToTab5Clip: mocks.webmToTab5Clip,
  tab5ClipToWebm: mocks.tab5ClipToWebm,
}));
vi.mock("../../src/redis/videoChatRedis", () => ({
  clearVideoChatQueue: mocks.clearQueue,
  pushVideoChatClip: mocks.pushClip,
  shiftVideoChatClip: mocks.shiftClip,
  unshiftVideoChatClip: mocks.unshiftClip,
}));
vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
  sampleRateState: mocks.sampleRateState,
  videoChatState: mocks.videoChatState,
}));
vi.mock("../../src/clientSetting/tileLayout", () => ({
  tileMeta: mocks.tileMeta,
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
      a: { stream: true, videoChatTarget: true },
      b: { stream: false, videoChatTarget: false },
      c: { stream: true, videoChatTarget: true },
    };
    mocks.videoChatState.inIndices = [];
    mocks.videoChatState.outIndices = [];
    mocks.shiftClip.mockResolvedValue(null);
    mocks.sampleRateState.sampleRate = { VIDEOCHAT: 44100 };
    mocks.sampleRateState.randomrate = { VIDEOCHAT: false };
    mocks.sampleRateState.randomraterange = {
      VIDEOCHAT: { min: 4000, max: 132300 },
    };
    mocks.sampleRateState.randomratemode = "random";
    mocks.videoChatState.lengthRange = { minMs: 300, maxMs: 1000 };
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("length は 300〜1000ms の整数", async () => {
    const mod = await loadModule();
    const random = vi.mocked(Math.random);
    random.mockReturnValue(0);
    expect(mod.randomVideoChatLength()).toBe(300);
    random.mockReturnValue(0.9999);
    expect(mod.randomVideoChatLength()).toBe(1000);
  });

  test("VIDEOCHAT <min>-<max> で設定した範囲から length を選ぶ", async () => {
    const mod = await loadModule();
    mocks.videoChatState.lengthRange = { minMs: 500, maxMs: 2500 };
    const random = vi.mocked(Math.random);
    random.mockReturnValue(0);
    expect(mod.randomVideoChatLength()).toBe(500);
    random.mockReturnValue(0.9999);
    expect(mod.randomVideoChatLength()).toBe(2500);

    mocks.requestEmit.mockClear();
    random.mockReturnValue(0);
    await mod.startVideoChat();
    expect(mocks.requestEmit).toHaveBeenCalledWith("a", {
      sessionId: expect.any(String),
      length: 500,
      maxLength: 2500,
    });
  });

  test("parseVideoChatLengthRange は秒を ms に変換し、下限 0.3 秒・上限 10 秒へ丸める", async () => {
    const mod = await loadModule();
    expect(mod.parseVideoChatLengthRange("0.5-2.5")).toEqual({
      ok: true,
      minMs: 500,
      maxMs: 2500,
    });
    expect(mod.parseVideoChatLengthRange("0.1-0.2")).toEqual({
      ok: true,
      minMs: 300,
      maxMs: 300,
    });
    expect(mod.parseVideoChatLengthRange("0.1-20")).toEqual({
      ok: true,
      minMs: 300,
      maxMs: 10000,
    });
    expect(mod.parseVideoChatLengthRange("0.3-0.3")).toEqual({
      ok: true,
      minMs: 300,
      maxMs: 300,
    });
    expect(mod.parseVideoChatLengthRange("2-0.5")).toEqual({
      ok: false,
      reason: "min>max",
    });
    expect(mod.parseVideoChatLengthRange("0.5-abc")).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(mod.parseVideoChatLengthRange("TRUE")).toBeUndefined();
    expect(mod.parseVideoChatLengthRange("MAYBE")).toBeUndefined();
    expect(mod.parseVideoChatLengthRange(undefined)).toBeUndefined();
  });

  test("保存済み範囲が不正でも 300〜10000ms に防御して読む", async () => {
    const mod = await loadModule();
    mocks.videoChatState.lengthRange = { minMs: 100, maxMs: 20000 };
    expect(mod.getVideoChatLengthRange()).toEqual({
      minMs: 300,
      maxMs: 10000,
    });
    mocks.videoChatState.lengthRange = { minMs: Number.NaN, maxMs: 0 };
    expect(mod.getVideoChatLengthRange()).toEqual({
      minMs: 300,
      maxMs: 300,
    });
  });

  test("videoChatTarget:true の端末だけを対象に開始し、初回は clip なしで送信する", async () => {
    const mod = await loadModule();
    const started = await mod.startVideoChat();

    expect(started).toBe(true);
    expect(mocks.clearQueue).toHaveBeenCalledTimes(1);
    expect(mocks.requestEmit).toHaveBeenCalledWith("a", {
      sessionId: expect.any(String),
      length: 300,
      maxLength: 1000,
    });
    expect(mocks.requestEmit.mock.calls[0][1].clip).toBeUndefined();
  });

  test("videoChatTarget:true の端末がいなければ開始しない", async () => {
    mocks.clientState.client = { b: { stream: true, videoChatTarget: false } };
    const mod = await loadModule();
    expect(await mod.startVideoChat()).toBe(false);
    expect(mocks.requestEmit).not.toHaveBeenCalled();
  });

  test("対象判定は stream ではなく videoChatTarget に従う", async () => {
    mocks.clientState.client = {
      a: { stream: true, videoChatTarget: false },
      c: { stream: false, videoChatTarget: true },
    };
    const mod = await loadModule();
    expect(await mod.startVideoChat()).toBe(true);
    expect(mocks.requestEmit).toHaveBeenCalledWith("c", {
      sessionId: expect.any(String),
      length: 300,
      maxLength: 1000,
    });
  });

  test("parseVideoChatTargetFlag は TRUE/FALSE のみ受け付ける", async () => {
    const mod = await loadModule();
    expect(mod.parseVideoChatTargetFlag("TRUE")).toBe(true);
    expect(mod.parseVideoChatTargetFlag("false")).toBe(false);
    expect(mod.parseVideoChatTargetFlag(" ON ")).toBeUndefined();
    expect(mod.parseVideoChatTargetFlag("MAYBE")).toBeUndefined();
    expect(mod.parseVideoChatTargetFlag(undefined)).toBeUndefined();
  });

  test("setVideoChatTarget は対象フラグを更新し、対象一覧へ反映する", async () => {
    const mod = await loadModule();

    expect(mod.setVideoChatTarget("a", false)).toBe(true);
    expect(mocks.clientState.client.a.videoChatTarget).toBe(false);
    expect(mod.getVideoChatTargets()).toEqual(["c"]);

    expect(mod.setVideoChatTarget("a", true)).toBe(true);
    expect(mod.getVideoChatTargets()).toEqual(["a", "c"]);

    expect(mod.setVideoChatTarget("missing", true)).toBe(false);
  });

  test("resumeVideoChatIfPending は実行中の保留クリップを対象端末へ中継する", async () => {
    const mod = await loadModule();
    await mod.startVideoChat();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    mocks.requestEmit.mockClear();
    mocks.shiftClip.mockResolvedValue(clip);

    await mod.resumeVideoChatIfPending();

    expect(mocks.requestEmit).toHaveBeenCalledWith("a", {
      sessionId,
      length: 300,
      maxLength: 1000,
      clip,
      sampleRate: 44100,
    });
  });

  test("resumeVideoChatIfPending は停止中・保留なしなら何もしない", async () => {
    const mod = await loadModule();
    mocks.shiftClip.mockResolvedValue(clip);

    await mod.resumeVideoChatIfPending();
    expect(mocks.shiftClip).not.toHaveBeenCalled();
    expect(mocks.requestEmit).not.toHaveBeenCalled();

    await mod.startVideoChat();
    mocks.requestEmit.mockClear();
    mocks.shiftClip.mockResolvedValue(null);

    await mod.resumeVideoChatIfPending();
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
      },
      "a",
    );

    expect(mocks.pushClip).toHaveBeenCalledWith(
      expect.objectContaining({
        container: "webm",
        mimeType: "video/webm",
        blob: clip.blob,
        from: "a",
      }),
    );
    expect(mocks.pushClip).toHaveBeenCalledTimes(1);
    expect(mocks.pushClip.mock.calls[0][0]).not.toHaveProperty("sampleRate");
    expect(mocks.shiftClip).toHaveBeenCalledTimes(1);
    expect(mocks.requestEmit).toHaveBeenCalledTimes(2);
    expect(mocks.requestEmit).toHaveBeenLastCalledWith("a", {
      sessionId,
      length: 300,
      maxLength: 1000,
      clip,
      sampleRate: 44100,
    });
  });

  test("再生リクエストには SAMPLERATE の VIDEOCHAT 値を載せる", async () => {
    const mod = await loadModule();
    await mod.startVideoChat();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    mocks.shiftClip.mockResolvedValue(clip);
    mocks.sampleRateState.sampleRate = { VIDEOCHAT: 88200 };

    await mod.handleVideoChatUpload(
      { sessionId, container: "webm", mimeType: "video/webm", blob: clip.blob },
      "a",
    );

    expect(mocks.requestEmit).toHaveBeenLastCalledWith("a", {
      sessionId,
      length: 300,
      maxLength: 1000,
      clip,
      sampleRate: 88200,
    });
  });

  test("RANDOM RATE 有効時は VIDEOCHAT の範囲から実効値を選ぶ", async () => {
    const mod = await loadModule();
    mocks.sampleRateState.randomrate = { VIDEOCHAT: true };
    mocks.sampleRateState.randomraterange = {
      VIDEOCHAT: { min: 88200, max: 88200 },
    };
    expect(mod.getVideoChatPlaybackSampleRate()).toBe(88200);

    mocks.sampleRateState.randomraterange = {
      VIDEOCHAT: { min: 11025, max: 11025 },
    };
    expect(mod.getVideoChatPlaybackSampleRate()).toBe(11025);

    mocks.sampleRateState.randomrate = { VIDEOCHAT: false };
    mocks.sampleRateState.sampleRate = { VIDEOCHAT: 44100 };
    expect(mod.getVideoChatPlaybackSampleRate()).toBe(44100);
  });

  test("VIDEOCHAT サンプルレートが未設定・不正なら 44100Hz にフォールバックする", async () => {
    const mod = await loadModule();
    await mod.startVideoChat();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    mocks.shiftClip.mockResolvedValue(clip);

    for (const invalid of [undefined, 0, -1, Number.NaN]) {
      mocks.requestEmit.mockClear();
      mocks.sampleRateState.sampleRate = { VIDEOCHAT: invalid as number };
      await mod.handleVideoChatUpload(
        { sessionId, container: "webm", mimeType: "video/webm", blob: clip.blob },
        "a",
      );
      expect(mocks.requestEmit).toHaveBeenLastCalledWith(
        "a",
        expect.objectContaining({ sampleRate: 44100 }),
      );
    }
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

  test("VIDEOCHAT IN は入力候補を index で絞り、videoChatTarget と AND で判定する", async () => {
    mocks.clientState.client = {
      a: { stream: true, videoChatTarget: true, index: 0 },
      b: { stream: true, videoChatTarget: false, index: 1 },
      c: { stream: true, videoChatTarget: true, index: 2 },
    };
    mocks.videoChatState.inIndices = [1, 2];
    const mod = await loadModule();

    expect(mod.getVideoChatInputTargets()).toEqual(["c"]);
    expect(await mod.startVideoChat()).toBe(true);
    expect(mocks.requestEmit).toHaveBeenCalledWith("c", {
      sessionId: expect.any(String),
      length: 300,
      maxLength: 1000,
    });
  });

  test("VIDEOCHAT OUT のみの端末には record:false で再生を依頼し、並行して IN へ録画を依頼する", async () => {
    mocks.clientState.client = {
      in1: { stream: true, videoChatTarget: true, index: 0 },
      out1: { stream: true, videoChatTarget: true, index: 1 },
    };
    mocks.videoChatState.inIndices = [0];
    mocks.videoChatState.outIndices = [1];
    const mod = await loadModule();

    expect(await mod.startVideoChat()).toBe(true);
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    mocks.requestEmit.mockClear();
    mocks.shiftClip.mockResolvedValue(clip);

    await mod.handleVideoChatUpload(
      { sessionId, container: "webm", mimeType: "video/webm", blob: clip.blob },
      "in1",
    );

    expect(mocks.requestEmit).toHaveBeenNthCalledWith(1, "out1", {
      sessionId,
      length: 300,
      maxLength: 1000,
      clip,
      sampleRate: 44100,
      record: false,
    });
    expect(mocks.requestEmit).toHaveBeenNthCalledWith(2, "in1", {
      sessionId,
      length: 300,
      maxLength: 1000,
    });
  });

  test("OUT 端末が IN にも含まれる場合は従来どおり再生と録画を同一リクエストで行う", async () => {
    mocks.clientState.client = {
      in1: { stream: true, videoChatTarget: true, index: 0 },
      both: { stream: true, videoChatTarget: true, index: 1 },
    };
    mocks.videoChatState.inIndices = [0, 1];
    mocks.videoChatState.outIndices = [1];
    mocks.shiftClip.mockResolvedValue(clip);
    const mod = await loadModule();
    await mod.startVideoChat();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    mocks.requestEmit.mockClear();

    await mod.handleVideoChatUpload(
      { sessionId, container: "webm", mimeType: "video/webm", blob: clip.blob },
      "in1",
    );

    expect(mocks.requestEmit).toHaveBeenCalledTimes(1);
    expect(mocks.requestEmit).toHaveBeenCalledWith("both", {
      sessionId,
      length: 300,
      maxLength: 1000,
      clip,
      sampleRate: 44100,
    });
  });

  test("VIDEOCHAT IN 設定時は IN 以外の端末からのアップロードを拒否する", async () => {
    mocks.clientState.client = {
      in1: { stream: true, videoChatTarget: true, index: 0 },
      out1: { stream: true, videoChatTarget: true, index: 1 },
    };
    mocks.videoChatState.inIndices = [0];
    const mod = await loadModule();
    await mod.startVideoChat();
    const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
    mocks.requestEmit.mockClear();

    await mod.handleVideoChatUpload(
      { sessionId, container: "webm", mimeType: "video/webm", blob: clip.blob },
      "out1",
    );

    expect(mocks.pushClip).not.toHaveBeenCalled();
    expect(mocks.requestEmit).not.toHaveBeenCalled();
  });

  describe("PROJECT モード", () => {
    const setupProjectClients = () => {
      mocks.clientState.client = {
        p1: { stream: true, videoChatTarget: true, projection: true },
        p2: { stream: true, videoChatTarget: true, projection: true },
        n1: { stream: true, videoChatTarget: true, projection: false },
        n2: { stream: true, videoChatTarget: true, projection: false },
        pOff: { stream: true, videoChatTarget: false, projection: true },
        nOff: { stream: true, videoChatTarget: false, projection: false },
      };
    };

    test("PROJECT モードでも TILE/全画面 mirror は OUT 端末のみに送る", async () => {
      setupProjectClients();
      for (const [id, client] of Object.entries(mocks.clientState.client)) {
        const indices: Record<string, number> = {
          p1: 0,
          p2: 1,
          n1: 2,
          n2: 3,
          pOff: 4,
          nOff: 5,
        };
        (client as { index?: number }).index = indices[id];
      }
      mocks.videoChatState.outIndices = [1, 3];
      const mod = await loadModule();
      const { setProjectMode } = await import("../../src/project/projectMode");
      setProjectMode(true);
      await mod.startVideoChat();
      const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
      mocks.requestEmit.mockClear();
      mocks.mirrorEmit.mockClear();
      mocks.shiftClip.mockResolvedValue(clip);
      mocks.sampleRateState.sampleRate = { VIDEOCHAT: 44100 };

      await mod.handleVideoChatUpload(
        { sessionId, container: "webm", mimeType: "video/webm", blob: clip.blob },
        "n1",
      );

      expect(mocks.requestEmit).toHaveBeenCalledWith(
        "n2",
        expect.objectContaining({ clip, sampleRate: 44100 }),
      );
      expect(mocks.mirrorEmit).toHaveBeenCalledTimes(1);
      expect(mocks.mirrorEmit).toHaveBeenCalledWith(
        "p2",
        expect.objectContaining({ clip, sampleRate: 44100 }),
      );
    });

    test("0.3倍速以上は非 project 端末で音声+映像、project 端末は映像のみ TILE mirror", async () => {
      setupProjectClients();
      const mod = await loadModule();
      const { setProjectMode } = await import("../../src/project/projectMode");
      setProjectMode(true);
      await mod.startVideoChat();
      const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
      mocks.requestEmit.mockClear();
      mocks.mirrorEmit.mockClear();
      mocks.shiftClip.mockResolvedValue(clip);
      mocks.sampleRateState.sampleRate = { VIDEOCHAT: 44100 };

      await mod.handleVideoChatUpload(
        {
          sessionId,
          container: "webm",
          mimeType: "video/webm",
          blob: clip.blob,
        },
        "p1",
      );

      expect(mocks.requestEmit).toHaveBeenCalledTimes(1);
      expect(mocks.requestEmit).toHaveBeenCalledWith("n1", {
        sessionId,
        length: 300,
        maxLength: 1000,
        clip,
        sampleRate: 44100,
      });
      expect(mocks.mirrorEmit).toHaveBeenCalledTimes(2);
      expect(mocks.mirrorEmit).toHaveBeenCalledWith("p1", {
        sessionId,
        clip,
        sampleRate: 44100,
        tile: true,
        key: "VIDEOCHAT",
        position: { top: 10, left: 20, width: 30, height: 40 },
      });
      expect(mocks.mirrorEmit).toHaveBeenCalledWith("p2", {
        sessionId,
        clip,
        sampleRate: 44100,
        tile: true,
        key: "VIDEOCHAT",
        position: { top: 10, left: 20, width: 30, height: 40 },
      });
    });

    test("0.3倍速未満は project 端末で音声+映像 TILE、他 project は TILE mirror、非 project は映像のみ全画面 mirror", async () => {
      setupProjectClients();
      const mod = await loadModule();
      const { setProjectMode } = await import("../../src/project/projectMode");
      setProjectMode(true);
      await mod.startVideoChat();
      const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
      mocks.requestEmit.mockClear();
      mocks.mirrorEmit.mockClear();
      mocks.sampleRateState.sampleRate = { VIDEOCHAT: 13229 };
      const clipFromN1 = { ...clip, from: "n1" };
      mocks.shiftClip.mockResolvedValue(clipFromN1);

      await mod.handleVideoChatUpload(
        {
          sessionId,
          container: "webm",
          mimeType: "video/webm",
          blob: clip.blob,
        },
        "n1",
      );

      expect(mocks.requestEmit).toHaveBeenCalledTimes(1);
      expect(mocks.requestEmit).toHaveBeenCalledWith("p1", {
        sessionId,
        length: 300,
        maxLength: 1000,
        clip: clipFromN1,
        sampleRate: 13229,
        tile: true,
        key: "VIDEOCHAT",
        position: { top: 10, left: 20, width: 30, height: 40 },
      });
      expect(mocks.mirrorEmit).toHaveBeenCalledTimes(2);
      expect(mocks.mirrorEmit).toHaveBeenCalledWith("p2", {
        sessionId,
        clip: clipFromN1,
        sampleRate: 13229,
        tile: true,
        key: "VIDEOCHAT",
        position: { top: 10, left: 20, width: 30, height: 40 },
      });
      expect(mocks.mirrorEmit).toHaveBeenCalledWith("n2", {
        sessionId,
        clip: clipFromN1,
        sampleRate: 13229,
      });
    });

    test("0.3倍速未満で非 project 候補が送信元のみなら送信元を mirror に使う", async () => {
      mocks.clientState.client = {
        p1: { stream: true, videoChatTarget: true, projection: true },
        n1: { stream: true, videoChatTarget: true, projection: false },
      };
      const mod = await loadModule();
      const { setProjectMode } = await import("../../src/project/projectMode");
      setProjectMode(true);
      await mod.startVideoChat();
      const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
      mocks.requestEmit.mockClear();
      mocks.mirrorEmit.mockClear();
      mocks.sampleRateState.sampleRate = { VIDEOCHAT: 13229 };
      const clipFromN1 = { ...clip, from: "n1" };
      mocks.shiftClip.mockResolvedValue(clipFromN1);

      await mod.handleVideoChatUpload(
        {
          sessionId,
          container: "webm",
          mimeType: "video/webm",
          blob: clip.blob,
        },
        "n1",
      );

      expect(mocks.mirrorEmit).toHaveBeenCalledTimes(1);
      expect(mocks.mirrorEmit).toHaveBeenCalledWith("n1", {
        sessionId,
        clip: clipFromN1,
        sampleRate: 13229,
      });
    });

    test("RANDOM RATE 有効時は回ごとに選んだ周波数を速度と PROJECT 振り分けに使う", async () => {
      mocks.clientState.client = {
        p1: { stream: true, videoChatTarget: true, projection: true },
        n1: { stream: true, videoChatTarget: true, projection: false },
      };
      const mod = await loadModule();
      const { setProjectMode } = await import("../../src/project/projectMode");
      setProjectMode(true);
      await mod.startVideoChat();
      const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
      mocks.shiftClip.mockResolvedValue(clip);
      mocks.sampleRateState.sampleRate = { VIDEOCHAT: 44100 };
      mocks.sampleRateState.randomrate = { VIDEOCHAT: true };

      // 88200Hz（2倍速）→ 0.3倍速以上なので非 project 端末が音声+映像。
      mocks.requestEmit.mockClear();
      mocks.mirrorEmit.mockClear();
      mocks.sampleRateState.randomraterange = {
        VIDEOCHAT: { min: 88200, max: 88200 },
      };
      await mod.handleVideoChatUpload(
        {
          sessionId,
          container: "webm",
          mimeType: "video/webm",
          blob: clip.blob,
        },
        "n1",
      );
      expect(mocks.requestEmit).toHaveBeenCalledWith("n1", {
        sessionId,
        length: 300,
        maxLength: 1000,
        clip,
        sampleRate: 88200,
      });
      expect(mocks.mirrorEmit).toHaveBeenCalledWith("p1", {
        sessionId,
        clip,
        sampleRate: 88200,
        tile: true,
        key: "VIDEOCHAT",
        position: { top: 10, left: 20, width: 30, height: 40 },
      });

      // 11025Hz（0.25倍速）→ 0.3倍速未満なので project 端末が音声+映像 TILE。
      mocks.requestEmit.mockClear();
      mocks.mirrorEmit.mockClear();
      mocks.sampleRateState.randomraterange = {
        VIDEOCHAT: { min: 11025, max: 11025 },
      };
      await mod.handleVideoChatUpload(
        {
          sessionId,
          container: "webm",
          mimeType: "video/webm",
          blob: clip.blob,
        },
        "n1",
      );
      expect(mocks.requestEmit).toHaveBeenCalledWith("p1", {
        sessionId,
        length: 300,
        maxLength: 1000,
        clip,
        sampleRate: 11025,
        tile: true,
        key: "VIDEOCHAT",
        position: { top: 10, left: 20, width: 30, height: 40 },
      });
      expect(mocks.mirrorEmit).toHaveBeenCalledWith("n1", {
        sessionId,
        clip,
        sampleRate: 11025,
      });
    });

    test("許容側に対象端末がいなければ clip を戻して中継しない", async () => {
      mocks.clientState.client = {
        n1: { stream: true, videoChatTarget: true, projection: false },
      };
      const mod = await loadModule();
      const { setProjectMode } = await import("../../src/project/projectMode");
      setProjectMode(true);
      await mod.startVideoChat();
      const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
      mocks.requestEmit.mockClear();
      mocks.mirrorEmit.mockClear();
      mocks.sampleRateState.sampleRate = { VIDEOCHAT: 13229 };
      mocks.shiftClip.mockResolvedValue(clip);

      await mod.handleVideoChatUpload(
        {
          sessionId,
          container: "webm",
          mimeType: "video/webm",
          blob: clip.blob,
        },
        "n1",
      );

      expect(mocks.unshiftClip).toHaveBeenCalledWith(clip);
      expect(mocks.requestEmit).not.toHaveBeenCalled();
      expect(mocks.mirrorEmit).not.toHaveBeenCalled();
    });
  });

  describe("Tab5 ブリッジ", () => {
    test("Tab5 への録画要求は videoChatTab5FromServer で送る", async () => {
      mocks.clientState.client = {
        t5: { stream: true, videoChatTarget: true, tab5: true },
      };
      const mod = await loadModule();

      expect(await mod.startVideoChat()).toBe(true);
      expect(mocks.requestEmit).not.toHaveBeenCalled();
      expect(mocks.tab5Emit).toHaveBeenCalledWith("t5", {
        sessionId: expect.any(String),
        length: 300,
        maxLength: 1000,
      });
    });

    test("Tab5 宛のクリップは MJPEG + PCM に変換して送る", async () => {
      mocks.clientState.client = {
        t5: { stream: true, videoChatTarget: true, tab5: true },
      };
      const mod = await loadModule();
      await mod.startVideoChat();
      const sessionId = mocks.tab5Emit.mock.calls[0][1].sessionId;
      mocks.tab5Emit.mockClear();
      mocks.shiftClip.mockResolvedValue(clip);

      await mod.handleVideoChatUpload(
        { sessionId, container: "webm", mimeType: "video/webm", blob: clip.blob },
        "t5",
      );

      expect(mocks.webmToTab5Clip).toHaveBeenCalledWith(clip.blob);
      expect(mocks.tab5Emit).toHaveBeenCalledWith("t5", {
        sessionId,
        length: 300,
        maxLength: 1000,
        sampleRate: 44100,
        fps: 15,
        frames: expect.any(ArrayBuffer),
        audio: expect.any(ArrayBuffer),
      });
    });

    test("Tab5 宛の変換に失敗しても例外を外へ出さず送信を諦める", async () => {
      mocks.clientState.client = {
        t5: { stream: true, videoChatTarget: true, tab5: true },
      };
      const mod = await loadModule();
      await mod.startVideoChat();
      const sessionId = mocks.tab5Emit.mock.calls[0][1].sessionId;
      mocks.tab5Emit.mockClear();
      mocks.shiftClip.mockResolvedValue(clip);
      mocks.webmToTab5Clip.mockRejectedValueOnce(new Error("ffmpeg failed"));
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      await mod.handleVideoChatUpload(
        { sessionId, container: "webm", mimeType: "video/webm", blob: clip.blob },
        "t5",
      );

      expect(mocks.tab5Emit).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalled();
    });

    test("Tab5 のアップロードは WebM に変換して既存キューへ載せる", async () => {
      const mod = await loadModule();
      await mod.startVideoChat();
      const sessionId = mocks.requestEmit.mock.calls[0][1].sessionId;
      mocks.requestEmit.mockClear();
      mocks.pushClip.mockClear();
      mocks.shiftClip.mockResolvedValue(null);
      const frames = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
      const audio = new Uint8Array([1, 2, 3, 4]).buffer;

      await mod.handleVideoChatTab5Upload(
        { sessionId, length: 300, fps: 15, frames, audio },
        "a",
      );

      expect(mocks.tab5ClipToWebm).toHaveBeenCalledWith({
        frames,
        audio,
        fps: 15,
        lengthMs: 300,
      });
      expect(mocks.pushClip).toHaveBeenCalledWith(
        expect.objectContaining({
          container: "webm",
          mimeType: "video/webm;codecs=vp9,opus",
          blob: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]).buffer,
          from: "a",
        }),
      );
    });

    test("未開始セッションの Tab5 アップロードは変換せず破棄する", async () => {
      const mod = await loadModule();
      await mod.handleVideoChatTab5Upload(
        {
          sessionId: "old",
          length: 300,
          fps: 15,
          frames: new Uint8Array([1]).buffer,
        },
        "a",
      );
      expect(mocks.tab5ClipToWebm).not.toHaveBeenCalled();
      expect(mocks.pushClip).not.toHaveBeenCalled();
    });
  });
});
