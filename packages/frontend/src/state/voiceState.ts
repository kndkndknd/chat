import type { voiceGenderType } from "../../../../types";

export const voiceState = {
  speechSynthesis: null as SpeechSynthesisUtterance | null,
  lang: "en-US",
  flag: true,
  gender: "default" as voiceGenderType,
};
