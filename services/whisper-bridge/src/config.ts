export type RuntimeConfig = {
  language: string;
  temperature: number;
  prompt: string;
};

export type BridgeConfig = {
  whisperServerUrl: string;
  backendWsUrl: string;
  backendWsInsecureTls: boolean;
  bridgeToken: string | null;
  inferenceTimeoutMs: number;
  ffmpegPath: string;
  configPort: number;
  runtime: RuntimeConfig;
};

const parseBoolean = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  return fallback;
};

const parsePositiveNumber = (
  value: string | undefined,
  fallback: number,
): number => {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const parseNonNegativeInteger = (
  value: string | undefined,
  fallback: number,
): number => {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const parseNonNegativeNumber = (
  value: string | undefined,
  fallback: number,
): number => {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

export const loadBridgeConfig = (
  env: NodeJS.ProcessEnv = process.env,
): BridgeConfig => ({
  whisperServerUrl:
    env.WHISPER_SERVER_URL ?? "http://127.0.0.1:8080/inference",
  backendWsUrl: env.WHISPER_BACKEND_WS_URL ?? "wss://127.0.0.1:8888/ws",
  // ローカル backend は自己署名証明書のため既定で検証を無効にする。
  backendWsInsecureTls: parseBoolean(
    env.WHISPER_BACKEND_WS_INSECURE_TLS,
    true,
  ),
  bridgeToken: env.STT_BRIDGE_TOKEN?.trim() || null,
  inferenceTimeoutMs: parsePositiveNumber(
    env.STT_INFERENCE_TIMEOUT_MS,
    10_000,
  ),
  ffmpegPath: env.FFMPEG_PATH ?? "ffmpeg",
  // 0 で runtime config 用のローカル WS サーバーを無効化する。
  configPort: parseNonNegativeInteger(env.STT_CONFIG_PORT, 9000),
  runtime: {
    language: env.STT_LANGUAGE ?? "ja",
    temperature: parseNonNegativeNumber(
      env.STT_TEMPERATURE,
      0.8,
    ),
    prompt: env.STT_PROMPT ?? "",
  },
});
