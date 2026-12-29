import { spawn as nodeSpawn } from "node:child_process";

export const TARGET_SAMPLE_RATE = 16000;
export const CHUNK_SECONDS = 2;
export const TARGET_CHUNK_BYTES =
  TARGET_SAMPLE_RATE * 2 * CHUNK_SECONDS; // s16le mono: 64,000 bytes

export type SpawnFn = typeof nodeSpawn;

/**
 * Float32Array (little-endian) の 1 チャンクを ffmpeg で
 * 16kHz mono s16le に変換する。
 */
export const resampleTo16kS16Le = (
  rawPcm: Buffer,
  sampleRate: number,
  ffmpegPath = "ffmpeg",
  spawnFn: SpawnFn = nodeSpawn,
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "f32le",
      "-ar",
      String(sampleRate),
      "-ac",
      "1",
      "-i",
      "pipe:0",
      "-ar",
      String(TARGET_SAMPLE_RATE),
      "-ac",
      "1",
      "-f",
      "s16le",
      "pipe:1",
    ];
    const proc = spawnFn(ffmpegPath, args, {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let settled = false;

    proc.stdout?.on("data", (data: Buffer) => out.push(data));
    proc.stderr?.on("data", (data: Buffer) => err.push(data));
    proc.on("error", (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    proc.on("close", (code: number | null) => {
      if (settled) return;
      settled = true;
      if (code !== 0) {
        reject(
          new Error(
            `ffmpeg exited with code ${code}: ${Buffer.concat(err).toString()}`,
          ),
        );
        return;
      }
      resolve(normalizeChunkBytes(Buffer.concat(out), TARGET_CHUNK_BYTES));
    });
    // 入力を早期に閉じた場合の EPIPE でプロセスを落とさない。
    proc.stdin?.on("error", () => undefined);
    proc.stdin?.end(rawPcm);
  });

export const normalizeChunkBytes = (
  pcm: Buffer,
  targetBytes: number = TARGET_CHUNK_BYTES,
): Buffer => {
  if (pcm.length === targetBytes) return pcm;
  if (pcm.length > targetBytes) return pcm.subarray(0, targetBytes);
  const padded = Buffer.alloc(targetBytes);
  pcm.copy(padded);
  return padded;
};

export const pcmToWav = (
  pcm: Buffer,
  sampleRate: number = TARGET_SAMPLE_RATE,
): Buffer => {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate (16bit mono)
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
};

export const targetInputBytes = (sampleRate: number): number =>
  Math.round(sampleRate * CHUNK_SECONDS) * Float32Array.BYTES_PER_ELEMENT;

/**
 * クライアントごとに生の Float32 PCM を 2 秒分蓄積する。
 * サンプルレートが変わった場合は蓄積中の音声を破棄して切り替える。
 */
export class ClientAudioAccumulator {
  private sampleRate: number | null = null;
  private buffer: Buffer = Buffer.alloc(0);

  push(
    audio: Buffer,
    sampleRate: number,
  ): { rawPcm: Buffer; sampleRate: number } | null {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) return null;
    if (this.sampleRate !== sampleRate) {
      this.sampleRate = sampleRate;
      this.buffer = Buffer.alloc(0);
    }
    this.buffer =
      this.buffer.length === 0
        ? Buffer.from(audio)
        : Buffer.concat([this.buffer, audio]);
    const chunkBytes = targetInputBytes(sampleRate);
    if (this.buffer.length < chunkBytes) return null;
    const rawPcm = Buffer.from(this.buffer.subarray(0, chunkBytes));
    this.buffer = this.buffer.subarray(chunkBytes);
    return { rawPcm, sampleRate };
  }

  reset(): void {
    this.sampleRate = null;
    this.buffer = Buffer.alloc(0);
  }
}
