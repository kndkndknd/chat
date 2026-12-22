import {
  pcmToWav,
  resampleTo16kS16Le,
  TARGET_SAMPLE_RATE,
  type SpawnFn,
} from "./audio.js";
import type { RuntimeConfig } from "./config.js";

export type TranscriberOptions = {
  whisperServerUrl: string;
  runtime: RuntimeConfig;
  timeoutMs: number;
  ffmpegPath?: string;
  spawnFn?: SpawnFn;
  fetchFn?: typeof fetch;
};

type WhisperResponse = { text?: unknown };

export const createWhisperTranscriber = (
  options: TranscriberOptions,
): ((rawPcm: Buffer, sampleRate: number) => Promise<string>) => {
  const fetchFn = options.fetchFn ?? fetch;
  const ffmpegPath = options.ffmpegPath ?? "ffmpeg";

  return async (rawPcm: Buffer, sampleRate: number): Promise<string> => {
    const pcm16k = await resampleTo16kS16Le(
      rawPcm,
      sampleRate,
      ffmpegPath,
      options.spawnFn,
    );
    const wav = pcmToWav(pcm16k, TARGET_SAMPLE_RATE);
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(wav)], { type: "audio/wav" }),
      "a.wav",
    );
    form.append("response_format", "json");
    form.append("language", options.runtime.language);
    form.append("temperature", String(options.runtime.temperature));
    if (options.runtime.prompt) form.append("prompt", options.runtime.prompt);

    const res = await fetchFn(options.whisperServerUrl, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`whisper-server: HTTP ${res.status}`);
    }
    const json = (await res.json()) as WhisperResponse;
    return typeof json.text === "string" ? json.text.trim() : "";
  };
};
