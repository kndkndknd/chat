export type RemoveFaceImageConfig = {
  enabled: boolean;
  binaryPath: string | null;
  timeoutMs: number;
  maxInputBytes: number;
  maxBase64Bytes: number;
  maxResponseBytes: number;
  concurrency: number;
  maxQueue: number;
  protocolVersion: number;
};

const parsePositiveInteger = (value: string | undefined, fallback: number): number => {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * 環境変数から画像モードの設定を読み出す。
 * .env の読み込み後に呼ばれることを前提にする。
 */
export const loadRemoveFaceImageConfig = (
  env: NodeJS.ProcessEnv = process.env,
): RemoveFaceImageConfig => ({
  enabled: (env.REMOVE_FACE_ENABLED ?? "false").toLowerCase() === "true",
  binaryPath: env.REMOVE_FACE_BIN?.trim() || null,
  timeoutMs: parsePositiveInteger(env.REMOVE_FACE_TIMEOUT_MS, 60_000),
  maxInputBytes: parsePositiveInteger(
    env.REMOVE_FACE_MAX_INPUT_BYTES,
    32 * 1024 * 1024,
  ),
  maxBase64Bytes: parsePositiveInteger(
    env.REMOVE_FACE_MAX_BASE64_BYTES,
    28 * 1024 * 1024,
  ),
  maxResponseBytes: parsePositiveInteger(
    env.REMOVE_FACE_MAX_RESPONSE_BYTES,
    36 * 1024 * 1024,
  ),
  concurrency: parsePositiveInteger(env.REMOVE_FACE_CONCURRENCY, 1),
  maxQueue: parsePositiveInteger(env.REMOVE_FACE_MAX_QUEUE, 4),
  protocolVersion: parsePositiveInteger(env.REMOVE_FACE_PROTOCOL_VERSION, 1),
});
