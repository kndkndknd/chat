import { EventEmitter } from "node:events";
import { describe, expect, test, vi } from "vitest";
import {
  ClientAudioAccumulator,
  normalizeChunkBytes,
  pcmToWav,
  resampleTo16kS16Le,
  targetInputBytes,
  TARGET_CHUNK_BYTES,
} from "../src/audio";

describe("pcmToWav", () => {
  test("16kHz mono s16le の WAV ヘッダ値を書き込む", () => {
    const pcm = Buffer.alloc(4, 1);
    const wav = pcmToWav(pcm, 16000);
    expect(wav.length).toBe(48);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.readUInt32LE(4)).toBe(36 + 4);
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.readUInt16LE(20)).toBe(1); // PCM
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt32LE(28)).toBe(32000);
    expect(wav.readUInt16LE(32)).toBe(2);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt32LE(40)).toBe(4);
    expect(wav.subarray(44).equals(pcm)).toBe(true);
  });
});

describe("normalizeChunkBytes", () => {
  test("短い場合はゼロ埋めし、長い場合は切り詰める", () => {
    const short = normalizeChunkBytes(Buffer.from([1, 2]), 4);
    expect(Array.from(short)).toEqual([1, 2, 0, 0]);
    const long = normalizeChunkBytes(Buffer.from([1, 2, 3, 4]), 2);
    expect(Array.from(long)).toEqual([1, 2]);
  });
});

describe("ClientAudioAccumulator", () => {
  test("2 秒分の Float32 PCM が揃ったら 1 チャンク返す", () => {
    const acc = new ClientAudioAccumulator();
    const chunkBytes = targetInputBytes(16000);
    expect(chunkBytes).toBe(16000 * 2 * 4);
    expect(acc.push(Buffer.alloc(chunkBytes / 2, 1), 16000)).toBeNull();
    const chunk = acc.push(Buffer.alloc(chunkBytes / 2, 1), 16000);
    expect(chunk?.rawPcm.length).toBe(chunkBytes);
    expect(chunk?.sampleRate).toBe(16000);
  });

  test("サンプルレートが変わると蓄積を破棄する", () => {
    const acc = new ClientAudioAccumulator();
    expect(acc.push(Buffer.alloc(100), 44100)).toBeNull();
    expect(acc.push(Buffer.alloc(100), 48000)).toBeNull();
    // 48000 で 2 秒分に足りない
    expect(acc.push(Buffer.alloc(targetInputBytes(48000) - 200), 48000)).toBeNull();
    expect(acc.push(Buffer.alloc(200), 48000)).not.toBeNull();
  });
});

describe("resampleTo16kS16Le", () => {
  test("ffmpeg の引数と出力正規化を確認する", async () => {
    const proc = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      stdin: EventEmitter & { end: ReturnType<typeof vi.fn> };
    };
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.stdin = Object.assign(new EventEmitter(), { end: vi.fn() });
    const spawnFn = vi.fn(() => proc as any);
    const input = Buffer.from([1, 2, 3, 4]);

    const promise = resampleTo16kS16Le(input, 44100, "/opt/ffmpeg", spawnFn as any);
    proc.stdout.emit("data", Buffer.from([9, 9]));
    proc.emit("close", 0);
    const result = await promise;

    expect(spawnFn).toHaveBeenCalledWith(
      "/opt/ffmpeg",
      expect.arrayContaining([
        "-f",
        "f32le",
        "-ar",
        "44100",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "s16le",
      ]),
      expect.anything(),
    );
    expect(proc.stdin.end).toHaveBeenCalledWith(input);
    expect(result.length).toBe(TARGET_CHUNK_BYTES);
    expect(result[0]).toBe(9);
    expect(result[1]).toBe(9);
    expect(result[2]).toBe(0);
  });

  test("ffmpeg が非ゼロ終了したら reject する", async () => {
    const proc = new EventEmitter() as any;
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.stdin = Object.assign(new EventEmitter(), { end: vi.fn() });
    const spawnFn = vi.fn(() => proc);

    const promise = resampleTo16kS16Le(
      Buffer.alloc(4),
      44100,
      "ffmpeg",
      spawnFn as any,
    );
    proc.stderr.emit("data", Buffer.from("boom"));
    proc.emit("close", 1);
    await expect(promise).rejects.toThrow(/ffmpeg exited with code 1/);
  });
});
