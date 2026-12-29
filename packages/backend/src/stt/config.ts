export type SttConfig = {
  enabledDefault: boolean;
  bridgeToken: string | null;
};

const parseBoolean = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  return fallback;
};

export const loadSttConfig = (
  env: NodeJS.ProcessEnv = process.env,
): SttConfig => ({
  enabledDefault: parseBoolean(env.STT_ENABLED_DEFAULT, false),
  bridgeToken: env.STT_BRIDGE_TOKEN?.trim() || null,
});
