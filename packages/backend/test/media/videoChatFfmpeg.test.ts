import { spawnSync } from "child_process";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import os from "os";
import path from "path";
import { describe, expect, test } from "vitest";
import {
  TAB5_AUDIO_SAMPLE_RATE,
  TAB5_VIDEO_FPS,
  tab5ClipToWebm,
  webmToTab5Clip,
} from "../../src/media/videoChatFfmpeg";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

const toArrayBuffer = (buf: Buffer): ArrayBuffer =>
  buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;

// テスト用の WebM (VP9 + Opus) を ffmpeg で生成する。
const createWebm = (withAudio: boolean): ArrayBuffer => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "videochat-ffmpeg-test-"));
  try {
    const out = path.join(dir, "in.webm");
    const args = [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "testsrc=size=320x240:rate=15",
      ...(withAudio ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100"] : []),
      "-t", "1",
      "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "40", "-cpu-used", "5",
      ...(withAudio ? ["-c:a", "libopus"] : ["-an"]),
      "-f", "webm", out,
    ];
    const result = spawnSync("ffmpeg", args, { stdio: "ignore" });
    if (result.status !== 0) throw new Error("failed to create test webm");
    return toArrayBuffer(readFileSync(out));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe.skipIf(!hasFfmpeg)("media/videoChatFfmpeg (ffmpeg)", () => {
  test("WebM を MJPEG + PCM へ変換し、JPEG 連結と 16kHz PCM になる", async () => {
    const webm = createWebm(true);
    const clip = await webmToTab5Clip(webm);

    expect(clip.fps).toBe(TAB5_VIDEO_FPS);
    const frames = new Uint8Array(clip.frames);
    // MJPEG は SOI (FFD8) で始まり EOI (FFD9) で終わる。
    expect(frames[0]).toBe(0xff);
    expect(frames[1]).toBe(0xd8);
    expect(frames[frames.length - 2]).toBe(0xff);
    expect(frames[frames.length - 1]).toBe(0xd9);
    expect(clip.audio).toBeDefined();
    const audioBytes = clip.audio?.byteLength ?? 0;
    // 1 秒分の 16kHz mono s16le でおよそ 32000 バイト。
    expect(audioBytes).toBeGreaterThan(TAB5_AUDIO_SAMPLE_RATE * 2 * 0.5);
    expect(audioBytes).toBeLessThan(TAB5_AUDIO_SAMPLE_RATE * 2 * 2);
  });

  test("音声なし WebM は audio なしの MJPEG になる", async () => {
    const clip = await webmToTab5Clip(createWebm(false));
    expect(clip.frames.byteLength).toBeGreaterThan(0);
    expect(clip.audio).toBeUndefined();
  });

  test("MJPEG + PCM を WebM (VP9 + Opus) へ変換できる", async () => {
    const clip = await webmToTab5Clip(createWebm(true));
    const webm = await tab5ClipToWebm({
      frames: clip.frames,
      audio: clip.audio,
      fps: clip.fps,
      lengthMs: 1000,
    });

    expect(webm.mimeType).toBe("video/webm;codecs=vp9,opus");
    const bytes = new Uint8Array(webm.blob);
    // EBML ヘッダ (1A 45 DF A3)。
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(webm.blob.byteLength).toBeGreaterThan(1000);
  });

  test("音声なしの MJPEG は映像のみの WebM へ変換できる", async () => {
    const clip = await webmToTab5Clip(createWebm(false));
    const webm = await tab5ClipToWebm({
      frames: clip.frames,
      fps: clip.fps,
      lengthMs: 1000,
    });
    expect(webm.mimeType).toBe("video/webm;codecs=vp9");
    expect(webm.blob.byteLength).toBeGreaterThan(1000);
  });
});
