import type { voskModelType } from "../../../../types";

export const VOSK_MODELS: Record<voskModelType, string> = {
  fr: "vosk-model-small-fr-0.22.tar.gz",
  en: "vosk-model-small-en-us-0.15.tar.gz",
  ja: "vosk-model-small-ja-0.22.tar.gz",
};

export const DEFAULT_VOSK_MODEL: voskModelType = "en";

export const VOSK_MODEL_VOICE_LANGS: Record<voskModelType, string> = {
  fr: "fr-FR",
  en: "en-US",
  ja: "ja-JP",
};

export const getVoskModelVoiceLang = (model: voskModelType): string =>
  VOSK_MODEL_VOICE_LANGS[model];

const VOSK_MODEL_COMMANDS: Record<string, voskModelType> = {
  FR: "fr",
  EN: "en",
  JA: "ja",
};

export const parseVoskModelCommand = (
  token: string,
): voskModelType | undefined => {
  if (!Object.prototype.hasOwnProperty.call(VOSK_MODEL_COMMANDS, token)) {
    return undefined;
  }
  return VOSK_MODEL_COMMANDS[token];
};

export const isVoskModelId = (value: unknown): value is voskModelType =>
  typeof value === "string" &&
  Object.prototype.hasOwnProperty.call(VOSK_MODELS, value);

export const getVoskModelUrl = (model: voskModelType): string =>
  `/voskModel/${VOSK_MODELS[model]}`;
