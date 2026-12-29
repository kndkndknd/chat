import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const makeTrack = (
  capabilities: Record<string, unknown> = { torch: true },
  apply: () => Promise<void> = async () => {},
) => ({
  getCapabilities: vi.fn(() => capabilities),
  applyConstraints: vi.fn(apply),
  addEventListener: vi.fn(),
});

const makeStream = (track: unknown) =>
  ({
    getVideoTracks: () => [track],
  }) as unknown as MediaStream;

const loadModules = async () => {
  vi.resetModules();
  const torch = await import("../../src/stream/torch");
  const state = await import("../../src/state");
  return { torch, state };
};

describe("frontend stream/torch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("detectTorchSupport は track の capabilities.torch のみ true と判定する", async () => {
    const { torch } = await loadModules();
    const supported = makeTrack({ torch: true }) as unknown as MediaStreamTrack;
    const unsupported = makeTrack({}) as unknown as MediaStreamTrack;
    const noApi = {} as MediaStreamTrack;

    expect(torch.detectTorchSupport(supported)).toBe(true);
    expect(torch.detectTorchSupport(unsupported)).toBe(false);
    expect(torch.detectTorchSupport(noApi)).toBe(false);
    expect(torch.detectTorchSupport(null)).toBe(false);
  });

  it("detectTorchSupport は getCapabilities の例外を false にする", async () => {
    const { torch } = await loadModules();
    const track = {
      getCapabilities: vi.fn(() => {
        throw new Error("unsupported");
      }),
    } as unknown as MediaStreamTrack;

    expect(torch.detectTorchSupport(track)).toBe(false);
  });

  it("initTorch は videoTrack を保存し対応可否を返す", async () => {
    const { torch, state } = await loadModules();
    const track = makeTrack();
    const result = torch.initTorch(makeStream(track));

    expect(result).toBe(true);
    expect(state.torchState.isSupported).toBe(true);
    expect(state.streamState.videoTrack).toBe(track);
  });

  it("非対応トラックでは STEADY / BLINK コマンドを無視する", async () => {
    const { torch, state } = await loadModules();
    const track = makeTrack({});
    torch.initTorch(makeStream(track));

    torch.handleTorchCommand({ mode: "steady", bpm: 60 });
    torch.handleTorchCommand({ mode: "blink", bpm: 60 });

    expect(state.torchState.mode).toBe("off");
    expect(track.applyConstraints).not.toHaveBeenCalled();
  });

  it("STEADY で torch:true を適用し、OFF で torch:false を適用する", async () => {
    const { torch, state } = await loadModules();
    const track = makeTrack();
    torch.initTorch(makeStream(track));

    torch.handleTorchCommand({ mode: "steady", bpm: 60 });
    await vi.advanceTimersByTimeAsync(0);

    expect(state.torchState.mode).toBe("steady");
    expect(track.applyConstraints).toHaveBeenCalledWith({
      advanced: [{ torch: true }],
    });

    torch.handleTorchCommand({ mode: "off", bpm: 60 });
    await vi.advanceTimersByTimeAsync(0);

    expect(state.torchState.mode).toBe("off");
    expect(track.applyConstraints).toHaveBeenLastCalledWith({
      advanced: [{ torch: false }],
    });
  });

  it("BLINK は1拍の中で ON/OFF を完了する", async () => {
    const { torch, state } = await loadModules();
    const track = makeTrack();
    torch.initTorch(makeStream(track));

    // bpm 120 -> 1拍 500ms -> 半拍 250ms ごとに切り替え
    torch.handleTorchCommand({ mode: "blink", bpm: 120 });
    await vi.advanceTimersByTimeAsync(0);
    expect(state.torchState.mode).toBe("blink");
    expect(track.applyConstraints).toHaveBeenCalledTimes(1);
    expect(track.applyConstraints).toHaveBeenLastCalledWith({
      advanced: [{ torch: true }],
    });

    await vi.advanceTimersByTimeAsync(249);
    expect(track.applyConstraints).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(track.applyConstraints).toHaveBeenCalledTimes(2);
    expect(track.applyConstraints).toHaveBeenLastCalledWith({
      advanced: [{ torch: false }],
    });

    await vi.advanceTimersByTimeAsync(250);
    expect(track.applyConstraints).toHaveBeenCalledTimes(3);
    expect(track.applyConstraints).toHaveBeenLastCalledWith({
      advanced: [{ torch: true }],
    });
  });

  it("BLINK 中の BPM 変更は即時に新しい周期へ追従する", async () => {
    const { torch } = await loadModules();
    const track = makeTrack();
    torch.initTorch(makeStream(track));

    torch.handleTorchCommand({ mode: "blink", bpm: 120 });
    await vi.advanceTimersByTimeAsync(0);
    expect(track.applyConstraints).toHaveBeenCalledTimes(1);

    // bpm 60 -> 半拍 500ms。以前の 250ms タイマーは発火しない。
    torch.updateTorchBpm(60);
    await vi.advanceTimersByTimeAsync(250);
    expect(track.applyConstraints).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(250);
    expect(track.applyConstraints).toHaveBeenCalledTimes(2);
    expect(track.applyConstraints).toHaveBeenLastCalledWith({
      advanced: [{ torch: false }],
    });
  });

  it("applyConstraints が失敗したら OFF にして点滅を止める", async () => {
    const { torch, state } = await loadModules();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const track = makeTrack({ torch: true }, async () => {
      throw new Error("apply failed");
    });
    torch.initTorch(makeStream(track));

    torch.handleTorchCommand({ mode: "blink", bpm: 60 });
    await vi.advanceTimersByTimeAsync(0);

    expect(errorSpy).toHaveBeenCalled();
    expect(state.torchState.mode).toBe("off");
    expect(state.torchState.isSupported).toBe(false);

    await vi.advanceTimersByTimeAsync(1000);
    expect(track.applyConstraints).toHaveBeenCalledTimes(1);
  });

  it("cleanupTorch は点滅を止めて消灯する", async () => {
    const { torch, state } = await loadModules();
    const track = makeTrack();
    torch.initTorch(makeStream(track));

    torch.handleTorchCommand({ mode: "blink", bpm: 60 });
    await vi.advanceTimersByTimeAsync(0);
    expect(track.applyConstraints).toHaveBeenCalledTimes(1);

    torch.cleanupTorch();
    await vi.advanceTimersByTimeAsync(0);

    expect(state.torchState.mode).toBe("off");
    expect(track.applyConstraints).toHaveBeenLastCalledWith({
      advanced: [{ torch: false }],
    });
    expect(track.applyConstraints).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1000);
    expect(track.applyConstraints).toHaveBeenCalledTimes(2);
  });

  it("トラックの ended でタイマーを止め、非対応・OFF にする", async () => {
    const { torch, state } = await loadModules();
    const track = makeTrack();
    let ended: (() => void) | undefined;
    track.addEventListener.mockImplementation((event: string, cb: () => void) => {
      if (event === "ended") ended = cb;
    });
    torch.initTorch(makeStream(track));

    torch.handleTorchCommand({ mode: "blink", bpm: 60 });
    await vi.advanceTimersByTimeAsync(0);

    ended?.();
    expect(state.torchState.mode).toBe("off");
    expect(state.torchState.isSupported).toBe(false);
    expect(state.streamState.videoTrack).toBeNull();

    await vi.advanceTimersByTimeAsync(1000);
    expect(track.applyConstraints).toHaveBeenCalledTimes(1);
  });
});
