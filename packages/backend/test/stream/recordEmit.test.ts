import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../src/state", () => ({
  currentState: { RECORD: false },
  cmdState: { VOICE: [] as string[] },
}));
vi.mock("../../src/socket/ioEmit", () => ({
  recordReqEmit: vi.fn(),
  voiceEmit: vi.fn(),
}));
vi.mock("../../src/stream/pushStateStream", () => ({
  pushStateStream: vi.fn(),
}));
vi.mock("../../src/redis/streamsRedis", () => ({
  streamsRedis: {
    getMaxRecordIndex: vi.fn(async () => null),
  },
}));

import { recordReqEmit } from "../../src/socket/ioEmit";
import {
  cancelRecordWindow,
  getRecordIndex,
  RECORD_CHUNK_COUNT,
  recordAsOtherEmit,
  recordChunkReceived,
  recordEmit,
} from "../../src/stream/recordEmit";
import { currentState } from "../../src/state";

describe("recordEmit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cancelRecordWindow();
  });

  test("録画はタイマーではなくチャンク数で終了する", () => {
    const index = getRecordIndex();
    recordEmit("client");

    expect(recordReqEmit).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "PLAYBACK",
        chunkCount: RECORD_CHUNK_COUNT,
        index,
      }),
      "client",
    );

    for (let i = 0; i < RECORD_CHUNK_COUNT - 1; i++) {
      recordChunkReceived("client", "PLAYBACK", index);
    }
    expect(currentState.RECORD).toBe(true);

    recordChunkReceived("client", "PLAYBACK", index);
    expect(currentState.RECORD).toBe(false);
  });

  test("古い recordIndex のチャンクは新しい録画に数えない", () => {
    const firstIndex = getRecordIndex();
    recordEmit();
    for (let i = 0; i < RECORD_CHUNK_COUNT; i++) {
      recordChunkReceived("client", "PLAYBACK", firstIndex);
    }

    const secondIndex = getRecordIndex();
    recordEmit();
    expect(currentState.RECORD).toBe(true);

    for (let i = 0; i < RECORD_CHUNK_COUNT; i++) {
      recordChunkReceived("client", "PLAYBACK", firstIndex);
    }
    expect(currentState.RECORD).toBe(true);

    for (let i = 0; i < RECORD_CHUNK_COUNT - 1; i++) {
      recordChunkReceived("client", "PLAYBACK", secondIndex);
    }
    expect(currentState.RECORD).toBe(true);

    recordChunkReceived("client", "PLAYBACK", secondIndex);
    expect(currentState.RECORD).toBe(false);
  });

  test("全端末へ送ってもチャンク数を合算して早く終わらない", () => {
    const index = getRecordIndex();
    recordEmit();

    for (let i = 0; i < RECORD_CHUNK_COUNT - 1; i++) {
      recordChunkReceived("client-a", "PLAYBACK", index);
      recordChunkReceived("client-b", "PLAYBACK", index);
    }
    expect(currentState.RECORD).toBe(true);

    recordChunkReceived("client-a", "PLAYBACK", index);
    expect(currentState.RECORD).toBe(false);
  });

  test("recordAsOtherEmit も開始時にチャンク数を送り、停止時は解除する", () => {
    recordAsOtherEmit("CUSTOM");
    expect(currentState.RECORD).toBe(true);
    expect(recordReqEmit).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "CUSTOM",
        chunkCount: RECORD_CHUNK_COUNT,
      }),
    );

    for (let i = 0; i < RECORD_CHUNK_COUNT - 1; i++) {
      recordChunkReceived("client", "CUSTOM");
    }
    expect(currentState.RECORD).toBe(true);
    recordChunkReceived("client", "CUSTOM");
    expect(currentState.RECORD).toBe(false);

    recordAsOtherEmit("CUSTOM");
    expect(currentState.RECORD).toBe(true);
    recordAsOtherEmit("CUSTOM");
    expect(currentState.RECORD).toBe(false);
  });

  test("recordAsOtherEmit は TIMELAPSE を記録しない", () => {
    recordAsOtherEmit("TIMELAPSE");

    expect(currentState.RECORD).toBe(false);
    expect(recordReqEmit).not.toHaveBeenCalled();
  });
});
