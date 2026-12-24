import { describe, expect, test } from "vitest";
import { getAudioSampleRate } from "../../src/mediaRecorder/recorder";

const makeStream = (audioTracks: unknown[]): MediaStream =>
  ({
    getAudioTracks: () => audioTracks,
  }) as unknown as MediaStream;

describe("getAudioSampleRate", () => {
  test("先頭音声トラックの getSettings().sampleRate を返す", () => {
    const stream = makeStream([
      { getSettings: () => ({ sampleRate: 48000 }) },
    ]);
    expect(getAudioSampleRate(stream)).toBe(48000);
  });

  test("音声トラックが無い場合は undefined", () => {
    expect(getAudioSampleRate(makeStream([]))).toBeUndefined();
  });

  test("getSettings が無い・値が不正な場合は undefined", () => {
    expect(getAudioSampleRate(makeStream([{}]))).toBeUndefined();
    expect(
      getAudioSampleRate(makeStream([{ getSettings: () => ({}) }])),
    ).toBeUndefined();
    expect(
      getAudioSampleRate(
        makeStream([{ getSettings: () => ({ sampleRate: 0 }) }]),
      ),
    ).toBeUndefined();
    expect(
      getAudioSampleRate(
        makeStream([{ getSettings: () => ({ sampleRate: Number.NaN }) }]),
      ),
    ).toBeUndefined();
  });
});
