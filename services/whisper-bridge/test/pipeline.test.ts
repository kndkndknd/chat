import { describe, expect, test, vi } from "vitest";
import { targetInputBytes } from "../src/audio";
import { TranscriptionPipeline } from "../src/pipeline";

const chunkFor = (sampleRate: number, fill: number): Buffer =>
  Buffer.alloc(targetInputBytes(sampleRate), fill);

type Deferred = {
  promise: Promise<string>;
  resolve: (value: string) => void;
  reject: (reason: unknown) => void;
};

const deferred = (): Deferred => {
  let resolve!: (value: string) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("TranscriptionPipeline", () => {
  test("直列実行し busy 中は最新 1 チャンクだけを保持する", async () => {
    const jobs: Deferred[] = [];
    const transcribe = vi.fn((_rawPcm: Buffer, _sampleRate: number, _id: string) => {
      const job = deferred();
      jobs.push(job);
      return job.promise;
    });
    const sendResult = vi.fn();
    const pipeline = new TranscriptionPipeline(transcribe, sendResult);

    pipeline.pushAudio("c1", chunkFor(16000, 1), 16000);
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(transcribe.mock.calls[0][0][0]).toBe(1);

    pipeline.pushAudio("c1", chunkFor(16000, 2), 16000);
    pipeline.pushAudio("c1", chunkFor(16000, 3), 16000);
    expect(pipeline.getPending()?.rawPcm[0]).toBe(3);

    jobs[0].resolve("first");
    await jobs[0].promise;
    await Promise.resolve();
    await Promise.resolve();

    expect(sendResult).toHaveBeenCalledWith("c1", "first");
    expect(transcribe).toHaveBeenCalledTimes(2);
    expect(transcribe.mock.calls[1][0][0]).toBe(3);

    jobs[1].resolve("latest");
    await jobs[1].promise;
    await Promise.resolve();
    expect(sendResult).toHaveBeenCalledWith("c1", "latest");
    expect(pipeline.isBusy()).toBe(false);
  });

  test("エラー時もログして次チャンクへ進み、空文字は送信しない", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const transcribe = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce("ok");
    const sendResult = vi.fn();
    const pipeline = new TranscriptionPipeline(transcribe, sendResult);

    pipeline.pushAudio("c1", chunkFor(16000, 1), 16000);
    pipeline.pushAudio("c1", chunkFor(16000, 2), 16000);
    await new Promise((resolve) => setImmediate(resolve));

    expect(errorSpy).toHaveBeenCalled();
    expect(transcribe).toHaveBeenCalledTimes(2);
    expect(sendResult).toHaveBeenCalledTimes(1);
    expect(sendResult).toHaveBeenCalledWith("c1", "ok");

    const transcribeEmpty = vi.fn().mockResolvedValue("   ");
    const sendEmpty = vi.fn();
    const pipeline2 = new TranscriptionPipeline(transcribeEmpty, sendEmpty);
    pipeline2.pushAudio("c1", chunkFor(16000, 1), 16000);
    await new Promise((resolve) => setImmediate(resolve));
    expect(sendEmpty).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
