import { afterEach, describe, expect, it, vi } from "vitest";
import {
  markSocketAlive,
  startWebSocketHeartbeat,
  WS_HEARTBEAT_INTERVAL_MS,
} from "../../src/socket/heartbeat";

type FakeSocket = {
  isAlive?: boolean;
  ping: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
};

const createSocket = (): FakeSocket => ({
  ping: vi.fn(),
  terminate: vi.fn(),
});

describe("socket/heartbeat", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("pong が返らない接続を terminate する", () => {
    vi.useFakeTimers();
    const alive = createSocket();
    const dead = createSocket();
    markSocketAlive(alive as never);
    markSocketAlive(dead as never);

    const timer = startWebSocketHeartbeat(
      { clients: new Set([alive, dead]) as never },
      1000,
    );

    vi.advanceTimersByTime(1000);
    expect(alive.ping).toHaveBeenCalledTimes(1);
    expect(dead.ping).toHaveBeenCalledTimes(1);
    expect(alive.isAlive).toBe(false);
    expect(dead.isAlive).toBe(false);

    // alive だけ pong が返った状態にする。
    markSocketAlive(alive as never);
    vi.advanceTimersByTime(1000);
    expect(dead.terminate).toHaveBeenCalledTimes(1);
    expect(alive.terminate).not.toHaveBeenCalled();
    expect(alive.ping).toHaveBeenCalledTimes(2);

    clearInterval(timer);
  });

  it("既定の ping 間隔は 30 秒", () => {
    expect(WS_HEARTBEAT_INTERVAL_MS).toBe(30_000);
  });
});
