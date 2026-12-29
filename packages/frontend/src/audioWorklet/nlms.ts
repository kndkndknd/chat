export type NlmsOptions = {
  taps: number;
  mu?: number;
  delta?: number;
  leakage?: number;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/**
 * 時間領域の NLMS 適応フィルタ。
 *
 * primary（マイク）から reference（スピーカー出力）の推定回り込みを引き、
 * 誤差 e を返す。AudioWorklet からも Vitest からも利用できるよう、
 * Web Audio に依存しない純粋なクラスにしている。
 */
export class NlmsFilter {
  readonly taps: number;

  private readonly weights: Float32Array;
  private readonly history: Float32Array;
  private writeIndex = 0;

  mu: number;
  delta: number;
  leakage: number;

  constructor(options: NlmsOptions) {
    const taps = Math.max(1, Math.floor(options.taps));
    this.taps = taps;
    this.weights = new Float32Array(taps);
    this.history = new Float32Array(taps);
    this.mu = clamp(options.mu ?? 0.1, 0, 1);
    this.delta = Math.max(options.delta ?? 1e-8, 0);
    this.leakage = clamp(options.leakage ?? 1e-5, 0, 1);
  }

  reset(): void {
    this.weights.fill(0);
    this.history.fill(0);
    this.writeIndex = 0;
  }

  /** デバッグ・テスト用。係数のコピーを返す。 */
  snapshotWeights(): Float32Array {
    return this.weights.slice();
  }

  /**
   * 適応を行わず参照信号の履歴だけを進める。
   * 無効中も履歴を最新に保ち、再有効化時の過渡を小さくする。
   */
  writeReference(reference: number): void {
    this.pushReference(reference);
  }

  processSample(
    primary: number,
    reference: number,
    update = true,
  ): number {
    const index = this.pushReference(reference);
    const taps = this.taps;

    let estimate = 0;
    let norm = 0;
    let historyIndex = index;
    let weightIndex = 0;

    for (; weightIndex <= index; weightIndex++) {
      const x = this.history[historyIndex--];
      estimate += this.weights[weightIndex] * x;
      norm += x * x;
    }
    historyIndex = taps - 1;
    for (; weightIndex < taps; weightIndex++) {
      const x = this.history[historyIndex--];
      estimate += this.weights[weightIndex] * x;
      norm += x * x;
    }

    const input = Number.isFinite(primary) ? primary : 0;
    const error = input - estimate;

    if (!Number.isFinite(error) || !Number.isFinite(norm)) {
      this.reset();
      return input;
    }

    if (update && this.mu > 0) {
      const gain = this.mu / (norm + this.delta);
      const leak = 1 - this.leakage;
      historyIndex = index;
      weightIndex = 0;

      for (; weightIndex <= index; weightIndex++) {
        const next =
          (this.weights[weightIndex] +
            gain * error * this.history[historyIndex--]) *
          leak;
        this.weights[weightIndex] = Number.isFinite(next) ? next : 0;
      }
      historyIndex = taps - 1;
      for (; weightIndex < taps; weightIndex++) {
        const next =
          (this.weights[weightIndex] +
            gain * error * this.history[historyIndex--]) *
          leak;
        this.weights[weightIndex] = Number.isFinite(next) ? next : 0;
      }
    }

    return error;
  }

  process(
    primary: Float32Array,
    reference: Float32Array,
    output: Float32Array,
    update = true,
  ): void {
    const length = Math.min(primary.length, reference.length, output.length);
    for (let i = 0; i < length; i++) {
      output[i] = this.processSample(primary[i], reference[i], update);
    }
    for (let i = length; i < output.length; i++) {
      output[i] = i < primary.length ? primary[i] : 0;
    }
  }

  private pushReference(reference: number): number {
    const index = this.writeIndex;
    this.history[index] = Number.isFinite(reference) ? reference : 0;
    this.writeIndex = index + 1 === this.taps ? 0 : index + 1;
    return index;
  }
}
