export type FaceMaskProviderName = "swift" | "sidecar";

export type FaceMaskProviderConfig = {
  provider: FaceMaskProviderName;
  sidecarUrl: string;
  sidecarToken: string | null;
  sidecarTimeoutMs: number;
  jpegQuality: number;
  upperArchInset: number;
};

const parsePositiveInteger = (
  value: string | undefined,
  fallback: number,
): number => {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const parseNumber = (value: string | undefined, fallback: number): number => {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/**
 * FACEMASK の画像処理プロバイダ設定。
 *
 * FACEMASK_PROVIDER=swift   macOS Vision の remove-faces を使う
 * FACEMASK_PROVIDER=sidecar Linux 向け MediaPipe sidecar を使う（既定）
 *
 * 不正な値は安全側の既定である sidecar にフォールバックする。
 */
export const loadFaceMaskProviderConfig = (
  env: NodeJS.ProcessEnv = process.env,
): FaceMaskProviderConfig => {
  const rawProvider = (env.FACEMASK_PROVIDER ?? "sidecar").trim().toLowerCase();
  const provider: FaceMaskProviderName =
    rawProvider === "swift" ? "swift" : "sidecar";

  return {
    provider,
    sidecarUrl: (env.FACE_MASK_SIDECAR_URL ?? "http://127.0.0.1:8091").replace(
      /\/+$/,
      "",
    ),
    sidecarToken: env.FACE_MASK_SIDECAR_TOKEN?.trim() || null,
    sidecarTimeoutMs: parsePositiveInteger(
      env.FACE_MASK_TIMEOUT_MS,
      10_000,
    ),
    jpegQuality: clamp(
      parsePositiveInteger(env.FACE_MASK_JPEG_QUALITY, 90),
      1,
      100,
    ),
    upperArchInset: clamp(
      parseNumber(env.FACE_MASK_UPPER_ARCH_INSET, 0.2),
      0,
      0.45,
    ),
  };
};
