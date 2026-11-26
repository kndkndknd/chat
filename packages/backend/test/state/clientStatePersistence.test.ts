import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { redis } from "../../src/redis/client";
import { loadAllStates } from "../../src/redis/stateRedis";
import { clientState } from "../../src/state/states/clientState";

describe("clientState.faceDetectCommand", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    (redis.get as any).mockImplementation(async () => null);
    for (const key of Object.keys(clientState.faceDetectCommand)) {
      delete clientState.faceDetectCommand[key];
    }
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("変更を state:faceDetectCommand に保存する", () => {
    const key = JSON.stringify(["10.0.0.1", "/1"]);

    clientState.faceDetectCommand[key] = true;
    vi.advanceTimersByTime(100);

    expect(redis.set).toHaveBeenCalledWith(
      "state:faceDetectCommand",
      JSON.stringify({ [key]: true }),
    );
  });

  it("loadAllStates で state:faceDetectCommand を復元する", async () => {
    const key = JSON.stringify(["10.0.0.1", "/1"]);
    (redis.get as any).mockImplementation(async (redisKey: string) =>
      redisKey === "state:faceDetectCommand"
        ? JSON.stringify({ [key]: true })
        : null,
    );

    await loadAllStates();

    expect(clientState.faceDetectCommand[key]).toBe(true);
  });
});
