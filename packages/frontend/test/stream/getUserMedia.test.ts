import { describe, expect, it, vi } from "vitest";
import { getUserMediaWithEnvironmentFallback } from "../../src/stream/getUserMedia";

const audio = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
} as MediaTrackConstraints;

const stream = {} as MediaStream;

describe("getUserMediaWithEnvironmentFallback", () => {
  it("背面カメラ (environment) を exact 指定して取得する", async () => {
    const getUserMedia = vi.fn(async () => stream);
    const result = await getUserMediaWithEnvironmentFallback(audio, {
      getUserMedia,
    });

    expect(result).toBe(stream);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({
      video: {
        width: { ideal: 640, max: 640 },
        height: { ideal: 360, max: 360 },
        frameRate: { ideal: 20, max: 20 },
        facingMode: { exact: "environment" },
      },
      audio,
    });
  });

  it("背面カメラが無い場合は facingMode なしで再取得する", async () => {
    const error = { name: "OverconstrainedError" };
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(stream);

    const result = await getUserMediaWithEnvironmentFallback(audio, {
      getUserMedia,
    });

    expect(result).toBe(stream);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    const secondArg = getUserMedia.mock.calls[1][0];
    expect(secondArg.video).not.toHaveProperty("facingMode");
    expect(secondArg.video).toEqual({
      width: { ideal: 640, max: 640 },
      height: { ideal: 360, max: 360 },
      frameRate: { ideal: 20, max: 20 },
    });
    expect(secondArg.audio).toBe(audio);
  });

  it("ConstraintNotSatisfiedError / NotFoundError もフォールバックする", async () => {
    for (const name of ["ConstraintNotSatisfiedError", "NotFoundError"]) {
      const getUserMedia = vi
        .fn()
        .mockRejectedValueOnce({ name })
        .mockResolvedValueOnce(stream);
      await expect(
        getUserMediaWithEnvironmentFallback(audio, { getUserMedia }),
      ).resolves.toBe(stream);
      expect(getUserMedia).toHaveBeenCalledTimes(2);
    }
  });

  it("権限拒否などは再試行せずそのまま失敗させる", async () => {
    const error = { name: "NotAllowedError" };
    const getUserMedia = vi.fn().mockRejectedValue(error);

    await expect(
      getUserMediaWithEnvironmentFallback(audio, { getUserMedia }),
    ).rejects.toBe(error);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });
});
