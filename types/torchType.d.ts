export type TorchMode = "off" | "steady" | "blink";

export type TorchCommand = {
  mode: TorchMode;
  bpm: number;
};
