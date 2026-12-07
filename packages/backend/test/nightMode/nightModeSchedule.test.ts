import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enableNightMode: vi.fn(),
  disableNightMode: vi.fn(),
}));

vi.mock("../../src/nightMode/nightMode", () => ({
  enableNightMode: mocks.enableNightMode,
  disableNightMode: mocks.disableNightMode,
}));

const importSchedule = () =>
  import("../../src/nightMode/nightModeSchedule");

describe("nightModeSchedule", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("19:00 以降または 11:00 より前を夜間ウィンドウとする", async () => {
    const { isNightWindow } = await importSchedule();

    expect(isNightWindow(new Date(2026, 5, 2, 18, 59))).toBe(false);
    expect(isNightWindow(new Date(2026, 5, 2, 19, 0))).toBe(true);
    expect(isNightWindow(new Date(2026, 5, 2, 23, 59))).toBe(true);
    expect(isNightWindow(new Date(2026, 5, 3, 0, 0))).toBe(true);
    expect(isNightWindow(new Date(2026, 5, 3, 10, 59))).toBe(true);
    expect(isNightWindow(new Date(2026, 5, 3, 11, 0))).toBe(false);
  });

  it("月曜はスケジュールを実行しない", async () => {
    const { isScheduleActiveDay } = await importSchedule();

    // 2026-06-01 は月曜日。
    expect(isScheduleActiveDay(new Date(2026, 5, 1, 20, 0))).toBe(false);
    expect(isScheduleActiveDay(new Date(2026, 5, 2, 20, 0))).toBe(true);
  });

  it("ウィンドウ境界で 1 回だけ有効化・解除し、月曜は状態を据え置く", async () => {
    const { tickNightModeSchedule } = await importSchedule();

    // 月曜 19:00 は発火しない。
    tickNightModeSchedule(new Date(2026, 5, 1, 19, 0));
    expect(mocks.enableNightMode).not.toHaveBeenCalled();

    // 火曜 19:00 で ON、同じウィンドウ内では再発火しない。
    tickNightModeSchedule(new Date(2026, 5, 2, 19, 0));
    expect(mocks.enableNightMode).toHaveBeenCalledTimes(1);
    tickNightModeSchedule(new Date(2026, 5, 2, 20, 0));
    expect(mocks.enableNightMode).toHaveBeenCalledTimes(1);

    // 水曜 11:00 で OFF、以後は再発火しない。
    tickNightModeSchedule(new Date(2026, 5, 3, 11, 0));
    expect(mocks.disableNightMode).toHaveBeenCalledTimes(1);
    tickNightModeSchedule(new Date(2026, 5, 3, 12, 0));
    expect(mocks.disableNightMode).toHaveBeenCalledTimes(1);
  });

  it("夜間ウィンドウ内で起動した場合は即座に有効化し、1分ごとに判定する", async () => {
    vi.useFakeTimers();
    // 2026-06-02 20:00 (火曜) に起動。
    vi.setSystemTime(new Date(2026, 5, 2, 20, 0));

    const { startNightModeSchedule, stopNightModeSchedule } =
      await importSchedule();
    startNightModeSchedule();

    expect(mocks.enableNightMode).toHaveBeenCalledTimes(1);

    // 翌 11:00 の tick で解除される。
    vi.setSystemTime(new Date(2026, 5, 3, 11, 0));
    vi.advanceTimersByTime(60 * 1000);
    expect(mocks.disableNightMode).toHaveBeenCalledTimes(1);

    stopNightModeSchedule();
  });

  it("夜間ウィンドウ外で起動した場合は有効化しない", async () => {
    vi.useFakeTimers();
    // 2026-06-02 12:00 (火曜) に起動。
    vi.setSystemTime(new Date(2026, 5, 2, 12, 0));

    const { startNightModeSchedule, stopNightModeSchedule } =
      await importSchedule();
    startNightModeSchedule();

    expect(mocks.enableNightMode).not.toHaveBeenCalled();
    stopNightModeSchedule();
  });
});
