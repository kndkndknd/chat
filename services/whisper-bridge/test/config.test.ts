import { describe, expect, test } from "vitest";
import { loadBridgeConfig } from "../src/config";

describe("loadBridgeConfig", () => {
  test("既定値", () => {
    const config = loadBridgeConfig({});
    expect(config).toEqual({
      whisperServerUrl: "http://127.0.0.1:8080/inference",
      backendWsUrl: "wss://127.0.0.1:8888/ws",
      backendWsInsecureTls: true,
      bridgeToken: null,
      inferenceTimeoutMs: 10000,
      ffmpegPath: "ffmpeg",
      configPort: 9000,
      runtime: {
        language: "ja",
        temperature: 0.8,
        prompt: "",
      },
    });
  });

  test("環境変数で上書きできる", () => {
    const config = loadBridgeConfig({
      WHISPER_SERVER_URL: "http://localhost:9001/inference",
      WHISPER_BACKEND_WS_URL: "wss://example.test/ws",
      WHISPER_BACKEND_WS_INSECURE_TLS: "false",
      STT_BRIDGE_TOKEN: " token ",
      STT_INFERENCE_TIMEOUT_MS: "5000",
      FFMPEG_PATH: "/opt/ffmpeg",
      STT_CONFIG_PORT: "0",
      STT_LANGUAGE: "en",
      STT_TEMPERATURE: "0",
      STT_PROMPT: "hello",
    });
    expect(config).toEqual({
      whisperServerUrl: "http://localhost:9001/inference",
      backendWsUrl: "wss://example.test/ws",
      backendWsInsecureTls: false,
      bridgeToken: "token",
      inferenceTimeoutMs: 5000,
      ffmpegPath: "/opt/ffmpeg",
      configPort: 0,
      runtime: {
        language: "en",
        temperature: 0,
        prompt: "hello",
      },
    });
  });
});
