import { beforeEach, describe, expect, test, vi } from "vitest";
import { redis } from "../../../src/redis/client";
import {
  buffKey,
  metaKey,
  parseStreamMeta,
  positionsByMeta,
  serializeStream,
  serializeStreamMeta,
  streamsRedis,
} from "../../../src/redis/streamsRedis";

const redisMock = redis as any;

let store: Map<string, string[]>;

const makeBuff = (over: Record<string, unknown> = {}) => ({
  source: "PLAYBACK",
  audio: new Uint8Array([1, 2]).buffer,
  video: "",
  bufferSize: 2,
  duration: 2 / 44100,
  timestamp: 100,
  ...over,
});

beforeEach(() => {
  store = new Map();
  vi.clearAllMocks();
  redisMock.rpush.mockImplementation(async (key: string, ...vals: string[]) => {
    const arr = store.get(key) ?? [];
    arr.push(...vals);
    store.set(key, arr);
    return arr.length;
  });
  redisMock.lrange.mockImplementation(
    async (key: string, _start: number, _stop: number) => store.get(key) ?? [],
  );
  redisMock.llen.mockImplementation(async (key: string) => (store.get(key) ?? []).length);
  redisMock.del.mockImplementation(async (key: string) => {
    const had = store.delete(key);
    return had ? 1 : 0;
  });
  redisMock.get.mockImplementation(async (key: string) => store.get(key)?.[0] ?? null);
  redisMock.set.mockImplementation(async (key: string, value: string) => {
    store.set(key, [String(value)]);
    return "OK";
  });
});

describe("streamsRedis meta", () => {
  test("meta の serialize / parse は未指定を -1 / 0 で表す", () => {
    const raw = serializeStreamMeta({ recordIndex: 4, recorderIndex: 2, timestamp: 99 });
    expect(parseStreamMeta(raw)).toEqual({
      recordIndex: 4,
      recorderIndex: 2,
      timestamp: 99,
    });

    expect(parseStreamMeta(serializeStreamMeta({}))).toEqual({
      recordIndex: -1,
      recorderIndex: -1,
      timestamp: 0,
    });
    expect(parseStreamMeta("not json")).toEqual({
      recordIndex: -1,
      recorderIndex: -1,
      timestamp: 0,
    });
  });

  test("positionsByMeta は対象だけを timestamp 昇順で返す", () => {
    const meta = [
      { recordIndex: 1, recorderIndex: 2, timestamp: 30 },
      { recordIndex: 1, recorderIndex: 3, timestamp: 10 },
      { recordIndex: 1, recorderIndex: 2, timestamp: 20 },
      { recordIndex: 2, recorderIndex: 2, timestamp: 5 },
    ];
    expect(positionsByMeta(meta, "recorderIndex", 2)).toEqual([3, 2, 0]);
    expect(positionsByMeta(meta, "recordIndex", 1)).toEqual([1, 2, 0]);
    expect(positionsByMeta(meta, "recorderIndex", 9)).toEqual([]);
  });

  test("push は main と meta を同時に追記し、端末 index で位置を引ける", async () => {
    await streamsRedis.push("PLAYBACK", makeBuff({ recorderIndex: 2, recordIndex: 1, timestamp: 100 }));
    await streamsRedis.push("PLAYBACK", makeBuff({ recorderIndex: 3, recordIndex: 1, timestamp: 200 }));
    await streamsRedis.push("PLAYBACK", makeBuff({ recorderIndex: 2, recordIndex: 2, timestamp: 300 }));

    const buffs = store.get(buffKey("PLAYBACK")) ?? [];
    const metas = store.get(metaKey("PLAYBACK")) ?? [];
    expect(buffs).toHaveLength(3);
    expect(metas).toHaveLength(3);

    await expect(
      streamsRedis.getPositionsByRecorderIndex("PLAYBACK", 2),
    ).resolves.toEqual([0, 2]);
    await expect(
      streamsRedis.getPositionsByRecorderIndex("PLAYBACK", 3),
    ).resolves.toEqual([1]);
    await expect(
      streamsRedis.getPositionsByRecordIndex("PLAYBACK", 1),
    ).resolves.toEqual([0, 1]);
    await expect(streamsRedis.getMaxRecordIndex("PLAYBACK")).resolves.toBe(2);
  });

  test("clear は main と meta の両方を削除する", async () => {
    await streamsRedis.push("PLAYBACK", makeBuff({ recorderIndex: 2 }));
    expect(store.has(buffKey("PLAYBACK"))).toBe(true);
    expect(store.has(metaKey("PLAYBACK"))).toBe(true);

    await streamsRedis.clear("PLAYBACK");

    expect(store.has(buffKey("PLAYBACK"))).toBe(false);
    expect(store.has(metaKey("PLAYBACK"))).toBe(false);
  });

  test("meta が無い旧データは lookup 時に再構築する", async () => {
    const b1 = makeBuff({ recorderIndex: 2, recordIndex: 5, timestamp: 100 });
    const b2 = makeBuff({ recorderIndex: 4, recordIndex: 6, timestamp: 200 });
    store.set(buffKey("PLAYBACK"), [serializeStream(b1), serializeStream(b2)]);

    await expect(
      streamsRedis.getPositionsByRecorderIndex("PLAYBACK", 4),
    ).resolves.toEqual([1]);

    expect(store.get(metaKey("PLAYBACK"))).toHaveLength(2);
    await expect(
      streamsRedis.getPositionsByRecordIndex("PLAYBACK", 5),
    ).resolves.toEqual([0]);
  });

  test("main と meta の長さが食い違う場合は再構築する", async () => {
    const b1 = makeBuff({ recorderIndex: 2, recordIndex: 5, timestamp: 100 });
    const b2 = makeBuff({ recorderIndex: 4, recordIndex: 6, timestamp: 200 });
    store.set(buffKey("PLAYBACK"), [serializeStream(b1), serializeStream(b2)]);
    store.set(metaKey("PLAYBACK"), [serializeStreamMeta(b1)]);

    await expect(
      streamsRedis.getPositionsByRecorderIndex("PLAYBACK", 4),
    ).resolves.toEqual([1]);

    expect(store.get(metaKey("PLAYBACK"))).toHaveLength(2);
  });

  test("recordIndex を持たないバッファは getRecordIndexEntries に出ない", async () => {
    await streamsRedis.push("PLAYBACK", makeBuff({ recorderIndex: 2, timestamp: 100 }));
    await streamsRedis.push(
      "PLAYBACK",
      makeBuff({ recorderIndex: 2, recordIndex: 8, timestamp: 200 }),
    );

    await expect(streamsRedis.getRecordIndexEntries("PLAYBACK")).resolves.toEqual([
      { recordIndex: 8, timestamp: 200 },
    ]);
  });
});
