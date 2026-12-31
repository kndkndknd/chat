import { spawn } from "child_process";
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import os from "os";
import path from "path";
import type { VideoChatTab5ClipType } from "../../../../types";

// Tab5 向け VIDEOCHAT ブリッジのフォーマット。
// 映像は MJPEG (JPEG 連結)、音声は 16kHz mono s16le PCM。
export const TAB5_VIDEO_FPS = 15;
export const TAB5_AUDIO_SAMPLE_RATE = 16000;
export const TAB5_AUDIO_CHANNELS = 1;

const toArrayBuffer = (buf: Buffer): ArrayBuffer =>
  buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;

const runFfmpeg = (args: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    proc.stderr.on("data", (chunk) => {
      // stderr は失敗時のログ用に末尾だけ保持する。
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-500)}`));
      }
    });
  });

const withTempDir = async <T>(fn: (dir: string) => Promise<T>): Promise<T> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "videochat-tab5-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

/**
 * ブラウザの WebM / Ogg クリップを Tab5 向け MJPEG + PCM へ変換する。
 * 音声ストリームが無いクリップでは audio を付けない。
 */
export async function webmToTab5Clip(blob: ArrayBuffer): Promise<VideoChatTab5ClipType> {
  return withTempDir(async (dir) => {
    const inputPath = path.join(dir, "input.bin");
    const framesPath = path.join(dir, "frames.mjpeg");
    const audioPath = path.join(dir, "audio.pcm");
    await writeFile(inputPath, Buffer.from(blob));

    // 映像と音声は別プロセスで変換する。音声なしクリップでは音声出力が
    // 失敗するが、frames が取れていれば音声なしとして扱う。
    await Promise.all([
      runFfmpeg([
        "-i", inputPath,
        "-map", "0:v:0",
        "-vf", `fps=${TAB5_VIDEO_FPS}`,
        "-q:v", "5",
        "-f", "mjpeg",
        framesPath,
      ]),
      runFfmpeg([
        "-i", inputPath,
        "-map", "0:a:0?",
        "-ar", String(TAB5_AUDIO_SAMPLE_RATE),
        "-ac", String(TAB5_AUDIO_CHANNELS),
        "-f", "s16le",
        audioPath,
      ]).catch(() => {
        // 音声ストリームがないクリップでは音声を付けない。
      }),
    ]);

    const frames = await readFile(framesPath).catch(() => Buffer.alloc(0));
    if (frames.byteLength === 0) {
      throw new Error("ffmpeg produced no video frames");
    }
    const audio = await readFile(audioPath).catch(() => Buffer.alloc(0));
    return {
      fps: TAB5_VIDEO_FPS,
      frames: toArrayBuffer(frames),
      ...(audio.byteLength > 0 ? { audio: toArrayBuffer(audio) } : {}),
    };
  });
}

/**
 * Tab5 の MJPEG + PCM を既存クライアントと同じ WebM (VP9 + Opus) へ変換する。
 * 音声が無い場合は映像のみの WebM を作る。
 */
export async function tab5ClipToWebm(input: {
  frames: ArrayBuffer;
  audio?: ArrayBuffer;
  fps: number;
  lengthMs?: number;
}): Promise<{ blob: ArrayBuffer; mimeType: string }> {
  return withTempDir(async (dir) => {
    const framesPath = path.join(dir, "frames.mjpeg");
    const audioPath = path.join(dir, "audio.pcm");
    const outputPath = path.join(dir, "output.webm");
    await writeFile(framesPath, Buffer.from(input.frames));

    const hasAudio = input.audio !== undefined && input.audio.byteLength > 0;
    if (hasAudio) {
      await writeFile(audioPath, Buffer.from(input.audio as ArrayBuffer));
    }

    const args = [
      "-f", "mjpeg",
      "-framerate", String(input.fps),
      "-i", framesPath,
      ...(hasAudio
        ? [
            "-f", "s16le",
            "-ar", String(TAB5_AUDIO_SAMPLE_RATE),
            "-ac", String(TAB5_AUDIO_CHANNELS),
            "-i", audioPath,
          ]
        : []),
      "-map", "0:v:0",
      "-c:v", "libvpx-vp9",
      "-b:v", "0",
      "-crf", "32",
      "-cpu-used", "5",
      "-row-mt", "1",
      "-pix_fmt", "yuv420p",
      // Opus は 48kHz が基準。ブラウザの MediaRecorder も 48kHz Opus を使う。
      ...(hasAudio
        ? ["-map", "1:a:0", "-c:a", "libopus", "-b:a", "32k", "-ar", "48000", "-ac", "1"]
        : ["-an"]),
      "-fps_mode", "cfr",
      "-r", String(input.fps),
      ...(input.lengthMs !== undefined && input.lengthMs > 0
        ? ["-t", (input.lengthMs / 1000).toFixed(3), "-shortest"]
        : []),
      "-f", "webm",
      outputPath,
    ];
    await runFfmpeg(args);

    const blob = await readFile(outputPath);
    if (blob.byteLength === 0) {
      throw new Error("ffmpeg produced an empty webm");
    }
    return {
      blob: toArrayBuffer(blob),
      mimeType: hasAudio ? "video/webm;codecs=vp9,opus" : "video/webm;codecs=vp9",
    };
  });
}
