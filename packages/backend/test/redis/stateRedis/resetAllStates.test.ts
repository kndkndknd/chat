import { afterEach, describe, expect, it, vi } from "vitest";

import { redis } from "../../../src/redis/client";
import { resetAllStates } from "../../../src/redis/stateRedis";
import { cmdState } from "../../../src/state/states/cmdState";
import { flagState } from "../../../src/state/states/flagState";
import { glitchState } from "../../../src/state/states/glitchState";
import { previousState } from "../../../src/state/states/previousState";
import { sampleRateState } from "../../../src/state/states/sampleRateState";
import { streamState } from "../../../src/state/states/streamState";

// 既定値から外れた状態を作り、リセットで戻ることを確認する。
const makeDirty = () => {
  cmdState.GAIN.MASTER = 0.1;
  cmdState.FADE.IN = 3;
  cmdState.VOICE = ["c1"];
  cmdState.voiceLang = "ja-JP";
  cmdState.voiceGender = "female";
  cmdState.SINEWAVE = { c1: 440 };
  streamState.basisBufferSize = 1024;
  streamState.filter.PLAYBACK.frequency = 5000;
  streamState.target.PLAYBACK = ["c1"];
  streamState.loop.CHAT = ["c1"];
  sampleRateState.sampleRate.CHAT = 22050;
  sampleRateState.randomrate.CHAT = true;
  glitchState.glitch.CHAT = true;
  flagState.mute = true;
  previousState.text = "PLAYBACK";
  previousState.stream.PLAYBACK = true;
};

afterEach(async () => {
  // 各テスト間で状態を持ち越さない。
  await resetAllStates();
});

describe("resetAllStates", () => {
  it("変更した永続化 state を生成時の初期値へ戻す", async () => {
    makeDirty();

    const keys = await resetAllStates();

    expect(keys).toContain("cmdState");
    expect(keys).toContain("streamState");
    expect(cmdState.GAIN.MASTER).toBe(1.0);
    expect(cmdState.FADE.IN).toBe(0);
    expect(cmdState.VOICE).toEqual([]);
    expect(cmdState.voiceLang).toBe("en-US");
    expect(cmdState.voiceGender).toBe("default");
    expect(cmdState.SINEWAVE).toEqual({});
    expect(streamState.basisBufferSize).toBe(8192);
    expect(streamState.filter.PLAYBACK.frequency).toBe(1000);
    expect(streamState.filter.PLAYBACK.flag).toBe(false);
    expect(streamState.target.PLAYBACK).toEqual([]);
    expect(streamState.loop.CHAT).toEqual([]);
    expect(sampleRateState.sampleRate.CHAT).toBe(44100);
    expect(sampleRateState.randomrate.CHAT).toBe(false);
    expect(glitchState.glitch.CHAT).toBe(false);
    expect(flagState.mute).toBe(false);
    expect(previousState.text).toBe("");
    expect(previousState.stream.PLAYBACK).toBe(false);
  });

  it("初期値を Redis の state:* キーへ書き戻す", async () => {
    makeDirty();
    vi.mocked(redis.set).mockClear();

    await resetAllStates();

    const calls = vi.mocked(redis.set).mock.calls as [string, string][];
    const written = calls.map(([key]) => key);
    expect(written).toContain("state:cmdState");
    expect(written).toContain("state:streamState");

    const cmdStateCall = calls.find(([key]) => key === "state:cmdState");
    expect(cmdStateCall).toBeDefined();
    const saved = JSON.parse(cmdStateCall![1]);
    expect(saved.GAIN.MASTER).toBe(1.0);
    expect(saved.VOICE).toEqual([]);
  });

  it("取得済みのネスト参照も初期値を返す", async () => {
    makeDirty();
    const gain = cmdState.GAIN;
    const filter = streamState.filter.PLAYBACK;

    await resetAllStates();

    expect(gain.MASTER).toBe(1.0);
    expect(filter.frequency).toBe(1000);
    expect(filter.flag).toBe(false);
  });
});
