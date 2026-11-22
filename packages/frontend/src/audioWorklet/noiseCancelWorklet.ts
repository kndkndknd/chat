import { contextState, gainState, noiseCancelState } from "../state";

const DEFAULT_TAPS = 512;
const DEFAULT_MU = 0.1;
const DELTA = 1e-8;
const LEAKAGE = 1e-5;
const RAMP_MS = 20;
const PARAM_RAMP_SECONDS = 0.01;

const isAudioWorkletAvailable = (): boolean =>
  typeof AudioWorkletNode !== "undefined" &&
  contextState.audioContext !== null &&
  contextState.audioContext.audioWorklet !== undefined;

/**
 * NOISECANCEL の ON/OFF スイッチ。
 * socket.ts の noiseCancelFromServer から呼ばれる。
 */
export const noiseCancelSwitch = (enabled: boolean): void => {
  const next = Boolean(enabled);
  if (noiseCancelState.modeEnabled === next) return;
  noiseCancelState.modeEnabled = next;
  applyNoiseCancelState(true);
};

/**
 * FEEDBACK コマンドが実際に発音中かどうかを通知する。
 * counterbalance の feedbackLevel() からは呼ばない（FEEDBACK コマンド限定）。
 */
export const setFeedbackActive = (active: boolean): void => {
  const next = Boolean(active);
  if (noiseCancelState.feedbackActive === next) return;
  noiseCancelState.feedbackActive = next;
  applyNoiseCancelState(false);
};

/**
 * CHAT セッション中かどうかを通知する。
 * PLAYBACK / TIMELAPSE などの他ストリームでは呼ばない。
 */
export const setChatActive = (active: boolean): void => {
  const next = Boolean(active);
  if (noiseCancelState.chatActive === next) return;
  noiseCancelState.chatActive = next;
  applyNoiseCancelState(false);
};

const applyNoiseCancelState = (modeChanged: boolean): void => {
  const node = noiseCancelState.node;
  const context = contextState.audioContext;
  if (!node || !context) return;

  const enabled =
    noiseCancelState.modeEnabled &&
    (noiseCancelState.feedbackActive || noiseCancelState.chatActive);
  const param = node.parameters.get("enabled");
  if (param) {
    param.setTargetAtTime(
      enabled ? 1 : 0,
      context.currentTime,
      PARAM_RAMP_SECONDS,
    );
  }

  // モードOFF→ON時だけ係数をリセットする。FEEDBACK/CHATのON/OFFでは
  // 係数を保持し、短時間のトグルで毎回再収束しないようにする。
  if (modeChanged && noiseCancelState.modeEnabled) {
    node.port.postMessage({ type: "reset" });
  }
};

/**
 * NLMS ノードと参照信号用 Delay を生成する。
 * AudioWorklet 非対応環境や初期化失敗時は null を返し、呼び出し側が
 * 従来の直接接続へフォールバックする。
 */
export const initNoiseCancelNode =
  async (): Promise<AudioWorkletNode | null> => {
    if (noiseCancelState.node) return noiseCancelState.node;
    if (!isAudioWorkletAvailable()) return null;
    if (!gainState.feedbackGain || !gainState.muteGain) return null;

    const context = contextState.audioContext!;

    try {
      await context.audioWorklet.addModule("./noise-cancel-processor.js");

      const node = new AudioWorkletNode(context, "noise-cancel-processor", {
        numberOfInputs: 2,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: "explicit",
        processorOptions: {
          taps: DEFAULT_TAPS,
          mu: DEFAULT_MU,
          delta: DELTA,
          leakage: LEAKAGE,
          rampMs: RAMP_MS,
        },
      });

      // 参照信号は最終出力（MASTER・パン・ミュート後）から取る。
      // DelayNode は音響遅延の補正ではなく、Web Audio の循環グラフを
      // 成立させるために最低 1 render quantum 必要。
      const referenceDelay = context.createDelay(0.1);
      referenceDelay.delayTime.setValueAtTime(
        128 / context.sampleRate,
        0,
      );
      gainState.muteGain.connect(referenceDelay);
      referenceDelay.connect(node, 0, 1);

      noiseCancelState.node = node;
      noiseCancelState.referenceDelay = referenceDelay;
      noiseCancelState.ready = true;
      applyNoiseCancelState(true);
      return node;
    } catch (error) {
      console.error("noise cancel worklet init failed:", error);
      noiseCancelState.ready = false;
      return null;
    }
  };
