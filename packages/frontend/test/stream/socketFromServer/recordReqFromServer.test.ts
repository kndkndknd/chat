import { beforeEach, describe, expect, test } from "vitest";

import {
  recordChunkSent,
  recordReqFromServer,
} from "../../../src/stream/socketFromServer/recordReqFromServer";
import { audioWorkletState } from "../../../src/state";

describe("recordReqFromServer", () => {
  beforeEach(() => {
    audioWorkletState.chat.flag.PLAYBACK = false;
    audioWorkletState.chat.flag.TIMELAPSE = false;
    audioWorkletState.chat.recordIndex.PLAYBACK = 0;
  });

  test("録画はタイマーではなくチャンク数で終了する", () => {
    recordReqFromServer({
      source: "PLAYBACK",
      chunkCount: 30,
      index: 1,
    });
    expect(audioWorkletState.chat.flag.PLAYBACK).toBe(true);
    expect(audioWorkletState.chat.recordIndex.PLAYBACK).toBe(1);

    for (let i = 0; i < 29; i++) {
      recordChunkSent("PLAYBACK");
    }
    expect(audioWorkletState.chat.flag.PLAYBACK).toBe(true);

    recordChunkSent("PLAYBACK");
    expect(audioWorkletState.chat.flag.PLAYBACK).toBe(false);
  });

  test("新しい録画要求はチャンク数のカウントをリセットする", () => {
    recordReqFromServer({
      source: "PLAYBACK",
      chunkCount: 30,
      index: 1,
    });
    for (let i = 0; i < 10; i++) {
      recordChunkSent("PLAYBACK");
    }

    recordReqFromServer({
      source: "PLAYBACK",
      chunkCount: 30,
      index: 2,
    });
    expect(audioWorkletState.chat.flag.PLAYBACK).toBe(true);
    expect(audioWorkletState.chat.recordIndex.PLAYBACK).toBe(2);

    for (let i = 0; i < 29; i++) {
      recordChunkSent("PLAYBACK");
    }
    expect(audioWorkletState.chat.flag.PLAYBACK).toBe(true);

    recordChunkSent("PLAYBACK");
    expect(audioWorkletState.chat.flag.PLAYBACK).toBe(false);
  });

  test("不正な chunkCount は無視する", () => {
    recordReqFromServer({ source: "PLAYBACK", chunkCount: 0 });

    expect(audioWorkletState.chat.flag.PLAYBACK).toBe(false);
  });

  test("TIMELAPSE の録画要求は無視する", () => {
    recordReqFromServer({ source: "TIMELAPSE", chunkCount: 30 });

    expect(audioWorkletState.chat.flag.TIMELAPSE).toBe(false);
  });
});
