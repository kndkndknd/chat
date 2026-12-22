import { describe, expect, test } from "vitest";
import { NlmsFilter } from "../../src/audioWorklet/nlms";

const makeNoise = (seed = 1) => {
  let state = seed;
  return () => {
    // 決定的な簡易 LCG。Math.random に依存しない。
    state = (state * 1664525 + 1013904223) >>> 0;
    return (state / 0xffffffff) * 2 - 1;
  };
};

describe("NlmsFilter", () => {
  test("合成した回り込みを適応除去する", () => {
    const taps = 32;
    const delay = 4;
    const echoGain = 0.5;
    const filter = new NlmsFilter({
      taps,
      mu: 0.2,
      delta: 1e-8,
      leakage: 0,
    });
    const noise = makeNoise(12345);
    const referenceHistory: number[] = [];

    let primaryEnergy = 0;
    let errorEnergy = 0;
    const warmup = 2000;
    const samples = 8000;

    for (let n = 0; n < samples; n++) {
      const reference = noise() * 0.3;
      referenceHistory.push(reference);
      const delayed =
        n >= delay ? referenceHistory[n - delay] * echoGain : 0;
      const primary = delayed + noise() * 0.001;
      const error = filter.processSample(primary, reference, true);

      if (n >= warmup) {
        primaryEnergy += primary * primary;
        errorEnergy += error * error;
      }
    }

    expect(primaryEnergy).toBeGreaterThan(0);
    // 収束後は回り込み成分が大きく減っている。
    expect(errorEnergy).toBeLessThan(primaryEnergy * 0.05);
  });

  test("update=false では係数を更新しない", () => {
    const filter = new NlmsFilter({ taps: 16, mu: 0.2, leakage: 0 });
    const noise = makeNoise(7);

    for (let i = 0; i < 500; i++) {
      filter.processSample(noise(), noise(), true);
    }

    const before = filter.snapshotWeights();
    for (let i = 0; i < 500; i++) {
      const output = filter.processSample(noise(), noise(), false);
      expect(Number.isFinite(output)).toBe(true);
    }
    const after = filter.snapshotWeights();

    expect(after).toEqual(before);
  });

  test("参照信号がゼロでも発散しない", () => {
    const filter = new NlmsFilter({ taps: 8, mu: 0.5, leakage: 0 });

    for (let i = 0; i < 100; i++) {
      const output = filter.processSample(0.5, 0, true);
      expect(Number.isFinite(output)).toBe(true);
    }
  });

  test("reset 後は入力がそのまま出る", () => {
    const filter = new NlmsFilter({ taps: 8, mu: 0.5, leakage: 0 });
    const noise = makeNoise(99);

    for (let i = 0; i < 100; i++) {
      filter.processSample(noise(), noise(), true);
    }

    filter.reset();
    expect(filter.processSample(0.5, 0, true)).toBe(0.5);
  });

  test("非有限値を与えてもNaNを出さない", () => {
    const filter = new NlmsFilter({ taps: 8, mu: 0.2, leakage: 0 });

    const output = filter.processSample(NaN, 1, true);
    expect(Number.isFinite(output)).toBe(true);
  });

  test("process は出力長を揃える", () => {
    const filter = new NlmsFilter({ taps: 8, mu: 0.1, leakage: 0 });
    const primary = new Float32Array([0.1, 0.2, 0.3]);
    const reference = new Float32Array([0.4, 0.5]);
    const output = new Float32Array(4);

    filter.process(primary, reference, output, false);

    expect(output[0]).toBeCloseTo(0.1, 5);
    expect(output[1]).toBeCloseTo(0.2, 5);
    expect(output[2]).toBeCloseTo(0.3, 5);
    expect(output[3]).toBe(0);
  });
});
