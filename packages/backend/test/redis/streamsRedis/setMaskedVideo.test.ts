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

  test("setMaskedVideo は video だけを置換し faceMasked を付ける", async () => {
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
    expect(JSON.parse(value)).toMatchObject({
      source: "PLAYBACK",
      video: "data:image/jpeg;base64,new",
      audio: "AAAA",
      bufferSize: 8192,
      faceMasked: true,
      faceMaskStatus: "masked",
    });
  });

  test("video が null なら画像を変えず no_face を記録する", async () => {
    redisMock.lindex.mockResolvedValueOnce(
      JSON.stringify({
        source: "PLAYBACK",
        video: "data:image/jpeg;base64,original",
        audio: "AAAA",
      }),
    );
    redisMock.lset.mockResolvedValueOnce("OK");

    await streamsRedis.setMaskedVideo("PLAYBACK", 4, null, "no_face");

    const [, , value] = redisMock.lset.mock.calls[0];
    expect(JSON.parse(value)).toMatchObject({
      video: "data:image/jpeg;base64,original",
      faceMasked: true,
      faceMaskStatus: "no_face",
    });
  });

  test("エントリが無ければ LSET しない", async () => {
    redisMock.lindex.mockResolvedValueOnce(null);

    await expect(
      streamsRedis.setMaskedVideo("PLAYBACK", 0, "new"),
    ).rejects.toThrow("stream entry not found");
    expect(redisMock.lset).not.toHaveBeenCalled();
  });
});
