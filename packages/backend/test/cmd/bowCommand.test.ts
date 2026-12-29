import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  flagState: { bowRotating: false },
  bowRotateEmit: vi.fn(),
}));

vi.mock("../../src/state", () => ({ flagState: mocks.flagState }));
vi.mock("../../src/socket/ioEmit", () => ({
  bowRotateEmit: mocks.bowRotateEmit,
}));

import { stopBowRotating, toggleBowRotating } from "../../src/cmd/bowCommand";

describe("bowCommand", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.flagState.bowRotating = false;
  });

  it("toggleBowRotating は状態を反転して送信する", () => {
    expect(toggleBowRotating()).toBe(true);
    expect(mocks.flagState.bowRotating).toBe(true);
    expect(mocks.bowRotateEmit).toHaveBeenLastCalledWith(true);

    expect(toggleBowRotating()).toBe(false);
    expect(mocks.flagState.bowRotating).toBe(false);
    expect(mocks.bowRotateEmit).toHaveBeenLastCalledWith(false);
  });

  it("stopBowRotating は回転中のときだけ停止を送信する", () => {
    stopBowRotating();
    expect(mocks.bowRotateEmit).not.toHaveBeenCalled();

    mocks.flagState.bowRotating = true;
    stopBowRotating();
    expect(mocks.flagState.bowRotating).toBe(false);
    expect(mocks.bowRotateEmit).toHaveBeenCalledWith(false);
  });
});
