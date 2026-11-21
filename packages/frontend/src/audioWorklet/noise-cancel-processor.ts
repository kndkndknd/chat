import { NlmsFilter } from "./nlms";

// AudioWorkletGlobalScope の最小宣言。プロジェクトの他 processor と同様に
// 型定義だけをローカルに持つ。
declare const sampleRate: number;
declare function registerProcessor(
  name: string,
  processor: typeof AudioWorkletProcessor,
): void;

interface NoiseCancelProcessorOptions {
  processorOptions?: {
    taps?: number;
    mu?: number;
    delta?: number;
    leakage?: number;
    rampMs?: number;
  };
}

const DEFAULT_TAPS = 512;
const DEFAULT_MU = 0.1;
const DEFAULT_DELTA = 1e-8;
const DEFAULT_LEAKAGE = 1e-5;
const DEFAULT_RAMP_MS = 20;

class NoiseCancelProcessor extends AudioWorkletProcessor {
  private filter: NlmsFilter;
  private wet = 0;
  private readonly rampCoefficient: number;

  constructor(options?: NoiseCancelProcessorOptions) {
    super();

    const processorOptions = options?.processorOptions ?? {};
    this.filter = new NlmsFilter({
      taps: processorOptions.taps ?? DEFAULT_TAPS,
      mu: processorOptions.mu ?? DEFAULT_MU,
      delta: processorOptions.delta ?? DEFAULT_DELTA,
      leakage: processorOptions.leakage ?? DEFAULT_LEAKAGE,
    });

    const rampSeconds = Math.max(
      0.001,
      (processorOptions.rampMs ?? DEFAULT_RAMP_MS) / 1000,
    );
    this.rampCoefficient = 1 - Math.exp(-1 / (sampleRate * rampSeconds));

    this.port.onmessage = (event) => {
      if (event.data?.type === "reset") {
        this.filter.reset();
        this.wet = 0;
      }
    };
  }

  static get parameterDescriptors() {
    return [
      {
        name: "enabled",
        defaultValue: 0,
        minValue: 0,
        maxValue: 1,
        automationRate: "k-rate",
      },
      {
        name: "mu",
        defaultValue: DEFAULT_MU,
        minValue: 0,
        maxValue: 1,
        automationRate: "k-rate",
      },
    ];
  }

  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean {
    const output = outputs[0]?.[0];
    if (!output) return true;

    const primary = inputs[0]?.[0];
    const reference = inputs[1]?.[0];

    if (!primary) {
      output.fill(0);
      return true;
    }

    const mu = parameters["mu"]?.[0];
    if (mu !== undefined && Number.isFinite(mu)) {
      this.filter.mu = Math.min(1, Math.max(0, mu));
    }

    // reference が未接続なら従来のマイク音をそのまま通す。
    if (!reference) {
      output.set(primary.subarray(0, output.length));
      return true;
    }

    const enabled = (parameters["enabled"]?.[0] ?? 0) >= 0.5;
    const length = Math.min(primary.length, reference.length, output.length);

    for (let i = 0; i < length; i++) {
      const target = enabled ? 1 : 0;
      this.wet += (target - this.wet) * this.rampCoefficient;

      // 完全に dry の間は重い NLMS 計算をせず、参照履歴だけ更新する。
      if (!enabled && this.wet < 1e-4) {
        this.wet = 0;
        this.filter.writeReference(reference[i]);
        output[i] = primary[i];
        continue;
      }

      const cleaned = this.filter.processSample(
        primary[i],
        reference[i],
        enabled,
      );
      output[i] = primary[i] + (cleaned - primary[i]) * this.wet;
    }

    for (let i = length; i < output.length; i++) {
      output[i] = i < primary.length ? primary[i] : 0;
    }

    return true;
  }
}

registerProcessor("noise-cancel-processor", NoiseCancelProcessor);
