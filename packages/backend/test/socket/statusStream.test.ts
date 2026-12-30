import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { StatusData, StatusSnapshot } from "../../src/cmd/status";
import {
  DEFAULT_STATUS_STREAM_INTERVAL_MS,
  StatusStream,
  resolveStatusStreamIntervalMs,
} from "../../src/socket/statusStream";

const makeStatusData = (overrides: Partial<StatusData["global"]> = {}): StatusData => ({
  clients: [],
  streams: [],
  global: {
    fadeIn: 0,
    fadeOut: 0,
    portament: 0,
    voiceLang: "en-US",
    clickFreq: 440,
    mute: false,
    emoji: false,
    vosk: false,
    sttBridge: false,
    bufferSize: 8192,
    floating: false,
    tile: false,
    randomRateMode: "random",
    project: false,
    ...overrides,
  },
});

describe("StatusStream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("購読直後に現在のスナップショットを1回送る", () => {
    const data = makeStatusData();
    const send = vi.fn();
    const stream = new StatusStream({
      collect: () => data,
      send,
      intervalMs: () => 150,
      now: () => 1000,
    });

    stream.subscribe("tui-1");

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("tui-1", {
      revision: 1,
      generatedAt: 1000,
      ...data,
    });
    expect(stream.getSubscriberIds()).toEqual(["tui-1"]);
  });

  test("変化が無い間は送信せず、変化したときだけ revision を進めて送る", () => {
    let data = makeStatusData();
    let now = 1000;
    const send = vi.fn();
    const stream = new StatusStream({
      collect: () => data,
      send,
      intervalMs: () => 150,
      now: () => now,
    });
    stream.subscribe("tui-1");
    send.mockClear();

    vi.advanceTimersByTime(450);
    expect(send).not.toHaveBeenCalled();

    data = makeStatusData({ mute: true });
    now = 2000;
    vi.advanceTimersByTime(150);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith("tui-1", {
      revision: 2,
      generatedAt: 2000,
      ...data,
    });

    vi.advanceTimersByTime(450);
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("複数購読者へ配信し、unsubscribe した購読者には送らない", () => {
    let data = makeStatusData();
    const send = vi.fn();
    const stream = new StatusStream({
      collect: () => data,
      send,
      intervalMs: () => 150,
    });
    stream.subscribe("tui-1");
    stream.subscribe("tui-2");
    send.mockClear();

    data = makeStatusData({ emoji: true });
    vi.advanceTimersByTime(150);
    expect(send.mock.calls.map(([id]) => id)).toEqual(["tui-1", "tui-2"]);

    send.mockClear();
    stream.unsubscribe("tui-1");
    data = makeStatusData({ project: true });
    vi.advanceTimersByTime(150);
    expect(send.mock.calls.map(([id]) => id)).toEqual(["tui-2"]);
  });

  test("購読者がいなくなるとタイマーを止める", () => {
    const stream = new StatusStream({
      collect: () => makeStatusData(),
      send: vi.fn(),
      intervalMs: () => 150,
    });

    stream.subscribe("tui-1");
    expect(vi.getTimerCount()).toBe(1);

    stream.unsubscribe("tui-1");
    expect(vi.getTimerCount()).toBe(0);
    expect(stream.getSubscriberIds()).toEqual([]);
  });

  test("unsubscribe 後の変化は再購読時に最新の revision で送る", () => {
    let data = makeStatusData();
    const send = vi.fn();
    const stream = new StatusStream({
      collect: () => data,
      send,
      intervalMs: () => 150,
    });
    stream.subscribe("tui-1");
    stream.unsubscribe("tui-1");
    send.mockClear();

    data = makeStatusData({ vosk: true });
    vi.advanceTimersByTime(450);
    expect(send).not.toHaveBeenCalled();

    stream.subscribe("tui-1");
    expect(send).toHaveBeenCalledTimes(1);
    const snapshot = send.mock.calls[0][1] as StatusSnapshot;
    expect(snapshot.revision).toBe(2);
    expect(snapshot.global.vosk).toBe(true);
  });
});

describe("resolveStatusStreamIntervalMs", () => {
  test("未指定・不正値は既定値", () => {
    expect(DEFAULT_STATUS_STREAM_INTERVAL_MS).toBe(150);
    expect(resolveStatusStreamIntervalMs(undefined)).toBe(150);
    expect(resolveStatusStreamIntervalMs("")).toBe(150);
    expect(resolveStatusStreamIntervalMs("abc")).toBe(150);
    expect(resolveStatusStreamIntervalMs("10")).toBe(150);
  });

  test("下限以上ならその値を使う", () => {
    expect(resolveStatusStreamIntervalMs("20")).toBe(20);
    expect(resolveStatusStreamIntervalMs("250")).toBe(250);
    expect(resolveStatusStreamIntervalMs("250.9")).toBe(250);
  });
});
