import { beforeEach, describe, expect, test, vi } from "vitest";
import { redis } from "../../../src/redis/client";
import {
  buffKey,
  streamsRedis,
} from "../../../src/redis/streamsRedis";

const redisMock = redis as any;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("streamsRedis getRaw / setMaskedVideo", () => {
  test("getRaw は生JSONをそのまま返す", async () => {
    redisMock.lindex.mockResolvedValueOnce('{"video":"old"}');

    await expect(streamsRedis.getRaw("PLAYBACK", 2)).resolves.toBe(
      '{"video":"old"}',
    );
    expect(redisMock.lindex).toHaveBeenCalledWith(buffKey("PLAYBACK"), 2);
  });

  test("setMaskedVideo は元の video を残し maskedVideo と faceMaskStatus を追加する", async () => {
    redisMock.lindex.mockResolvedValueOnce(
      JSON.stringify({
        source: "PLAYBACK",
        video: "data:image/jpeg;base64,old",
        audio: "AAAA",
        bufferSize: 8192,
        duration: 0.1,
      }),
    );
    redisMock.lset.mockResolvedValueOnce("OK");

    await streamsRedis.setMaskedVideo(
      "PLAYBACK",
      3,
      "data:image/jpeg;base64,new",
    );

    expect(redisMock.lindex).toHaveBeenCalledWith(buffKey("PLAYBACK"), 3);
    expect(redisMock.lset).toHaveBeenCalledTimes(1);
    const [key, index, value] = redisMock.lset.mock.calls[0];
    expect(key).toBe(buffKey("PLAYBACK"));
    expect(index).toBe(3);
    const saved = JSON.parse(value);
    expect(saved).toMatchObject({
      source: "PLAYBACK",
      video: "data:image/jpeg;base64,old",
      maskedVideo: "data:image/jpeg;base64,new",
      audio: "AAAA",
      bufferSize: 8192,
      faceMaskStatus: "masked",
    });
    expect("faceMasked" in saved).toBe(false);
  });

  test("video が null なら maskedVideo を消し no_face を記録する", async () => {
    redisMock.lindex.mockResolvedValueOnce(
      JSON.stringify({
        source: "PLAYBACK",
        video: "data:image/jpeg;base64,original",
        maskedVideo: "stale",
        audio: "AAAA",
      }),
    );
    redisMock.lset.mockResolvedValueOnce("OK");

    await streamsRedis.setMaskedVideo("PLAYBACK", 4, null, "no_face");

    const [, , value] = redisMock.lset.mock.calls[0];
    expect(JSON.parse(value)).toMatchObject({
      video: "data:image/jpeg;base64,original",
      faceMaskStatus: "no_face",
    });
    expect("maskedVideo" in JSON.parse(value)).toBe(false);
    expect("faceMasked" in JSON.parse(value)).toBe(false);
  });

  test("エントリが無ければ LSET しない", async () => {
    redisMock.lindex.mockResolvedValueOnce(null);

    await expect(
      streamsRedis.setMaskedVideo("PLAYBACK", 0, "new"),
    ).rejects.toThrow("stream entry not found");
    expect(redisMock.lset).not.toHaveBeenCalled();
  });
});

describe("streamsRedis masked stream", () => {
  test("PLAYBACK_MASKED は元リストを読み、maskedVideo があれば video に使う", async () => {
    redisMock.lindex.mockResolvedValueOnce(
      JSON.stringify({
        source: "PLAYBACK",
        audio: "AAAA",
        video: "data:image/jpeg;base64,original",
        maskedVideo: "data:image/jpeg;base64,masked",
        faceMaskStatus: "masked",
        bufferSize: 8192,
        duration: 0.1,
      }),
    );

    const entry = await streamsRedis.get("PLAYBACK_MASKED", 0);

    expect(redisMock.lindex).toHaveBeenCalledWith(buffKey("PLAYBACK"), 0);
    expect(entry?.video).toBe("data:image/jpeg;base64,masked");
  });

  test("maskedVideo が無いフレームは元の video を使う", async () => {
    redisMock.lindex.mockResolvedValueOnce(
      JSON.stringify({
        source: "PLAYBACK",
        audio: "AAAA",
        video: "data:image/jpeg;base64,original",
        faceMaskStatus: "no_face",
        bufferSize: 8192,
        duration: 0.1,
      }),
    );

    const entry = await streamsRedis.get("PLAYBACK_MASKED", 0);

    expect(entry?.video).toBe("data:image/jpeg;base64,original");
  });

  test("PLAYBACK_MASKED の長さ・meta は元ストリームを参照する", async () => {
    redisMock.llen.mockResolvedValueOnce(3);
    const length = await streamsRedis.getLength("PLAYBACK_MASKED");
    expect(length).toBe(3);
    expect(redisMock.llen).toHaveBeenCalledWith(buffKey("PLAYBACK"));

    redisMock.llen.mockResolvedValueOnce(1);
    redisMock.llen.mockResolvedValueOnce(1);
    redisMock.lrange.mockResolvedValueOnce([
      JSON.stringify({ r: 2, c: 1, t: 100 }),
    ]);

    await expect(streamsRedis.readMeta("PLAYBACK_MASKED")).resolves.toEqual([
      { recordIndex: 2, recorderIndex: 1, timestamp: 100 },
    ]);
    expect(redisMock.lrange).toHaveBeenCalledWith(
      "streams:PLAYBACK:meta",
      0,
      -1,
    );
  });

  test("CLEAR PLAYBACK_MASKED はマスク済みフィールドだけ削除する", async () => {
    redisMock.lrange.mockResolvedValueOnce([
      JSON.stringify({
        source: "PLAYBACK",
        audio: "AAAA",
        video: "original",
        maskedVideo: "masked",
        faceMaskStatus: "masked",
      }),
      JSON.stringify({
        source: "PLAYBACK",
        audio: "BBBB",
        video: "original2",
      }),
    ]);
    redisMock.lset.mockResolvedValue("OK");

    await streamsRedis.clear("PLAYBACK_MASKED");

    expect(redisMock.del).not.toHaveBeenCalled();
    expect(redisMock.lset).toHaveBeenCalledTimes(1);
    const [key, index, value] = redisMock.lset.mock.calls[0];
    expect(key).toBe(buffKey("PLAYBACK"));
    expect(index).toBe(0);
    const saved = JSON.parse(value);
    expect(saved.video).toBe("original");
    expect("maskedVideo" in saved).toBe(false);
    expect("faceMaskStatus" in saved).toBe(false);
  });

  test("CLEAR PLAYBACK_MASKED は 1000 件ずつ分割して読む", async () => {
    const chunk = Array.from({ length: 1000 }, () =>
      JSON.stringify({ source: "PLAYBACK", audio: "AAAA", video: "original" }),
    );
    redisMock.lrange
      .mockResolvedValueOnce(chunk)
      .mockResolvedValueOnce([]);
    redisMock.lset.mockResolvedValue("OK");

    await streamsRedis.clear("PLAYBACK_MASKED");

    expect(redisMock.lrange).toHaveBeenNthCalledWith(
      1,
      buffKey("PLAYBACK"),
      0,
      999,
    );
    expect(redisMock.lrange).toHaveBeenNthCalledWith(
      2,
      buffKey("PLAYBACK"),
      1000,
      1999,
    );
    expect(redisMock.lset).not.toHaveBeenCalled();
  });

  test("CLEAR PLAYBACK は従来どおり元データを削除する", async () => {
    redisMock.del.mockResolvedValueOnce(1);

    await streamsRedis.clear("PLAYBACK");

    expect(redisMock.del).toHaveBeenCalledWith(buffKey("PLAYBACK"));
    expect(redisMock.del).toHaveBeenCalledWith("streams:PLAYBACK:meta");
  });
});
