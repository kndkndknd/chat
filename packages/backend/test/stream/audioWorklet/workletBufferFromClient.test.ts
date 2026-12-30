import { beforeEach, describe, expect, test, vi } from "vitest";

const { chatReceiveMock, pushMock, clientStateRef, streamStateRef } = vi.hoisted(() => ({
  chatReceiveMock: vi.fn(),
  pushMock: vi.fn(async () => undefined),
  clientStateRef: { client: {} as Record<string, { index?: number; stream?: boolean }> },
  streamStateRef: { basisBufferSize: 8192, chatIn: [] as number[] },
}));

vi.mock("../../../src/stream/chatReceive", () => ({
  chatReceive: chatReceiveMock,
}));
vi.mock("../../../src/data", () => ({
  streamList: ["PLAYBACK", "TIMELAPSE", "EMPTY"],
  streamsRedis: {
    push: pushMock,
    incrementIndex: vi.fn(async () => 1),
    hasKey: vi.fn(async () => true),
    initKey: vi.fn(async () => undefined),
  },
}));
vi.mock("../../../src/stream/pushStateStream", () => ({
  pushStateStream: vi.fn(),
}));
vi.mock("../../../src/state", () => ({
  streamState: streamStateRef,
  clientState: clientStateRef,
}));

import { workletBufferFromClient } from "../../../src/stream/audioWorklet/workletBufferFromClient";

describe("workletBufferFromClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientStateRef.client = {};
    streamStateRef.chatIn = [];
  });

  test("CHAT は byteLength ではなく frames 数を bufferSize にする", async () => {
    const frames = 8192;
    const audio = new Float32Array(frames).buffer;

    await workletBufferFromClient(
      { video: "", audio, source: "CHAT", bufferSize: frames },
      "client-1",
    );

    expect(chatReceiveMock).toHaveBeenCalledTimes(1);
    const buff = chatReceiveMock.mock.calls[0][0];
    expect(buff.bufferSize).toBe(frames);
    expect(buff.duration).toBeCloseTo(frames / 44100);
    expect(buff.from).toBe("client-1");
  });

  test("許可されていない source は拒否する", async () => {
    await workletBufferFromClient(
      {
        video: "",
        audio: new Float32Array(8192).buffer,
        source: "UNKNOWN",
        bufferSize: 8192,
      },
      "client-1",
    );

    expect(chatReceiveMock).not.toHaveBeenCalled();
  });

  test("CHAT IN 設定時は IN に含まれない端末の CHAT バッファを拒否する", async () => {
    streamStateRef.chatIn = [1];
    clientStateRef.client["client-1"] = { index: 0, stream: true };
    clientStateRef.client["client-2"] = { index: 1, stream: true };

    await workletBufferFromClient(
      {
        video: "",
        audio: new Float32Array(8).buffer,
        source: "CHAT",
        bufferSize: 8,
      },
      "client-1",
    );
    expect(chatReceiveMock).not.toHaveBeenCalled();

    await workletBufferFromClient(
      {
        video: "",
        audio: new Float32Array(8).buffer,
        source: "CHAT",
        bufferSize: 8,
      },
      "client-2",
    );
    expect(chatReceiveMock).toHaveBeenCalledTimes(1);
  });

  test("PLAYBACK は録音元端末の index を recorderIndex として保存する", async () => {
    clientStateRef.client["client-1"] = { index: 4 };

    await workletBufferFromClient(
      {
        video: "",
        audio: new Float32Array(8).buffer,
        source: "PLAYBACK",
        bufferSize: 8,
        index: 7,
      },
      "client-1",
    );

    expect(pushMock).toHaveBeenCalledWith(
      "PLAYBACK",
      expect.objectContaining({ recordIndex: 7, recorderIndex: 4 }),
    );
  });

  test("clientState に居ない接続は recorderIndex を付けない", async () => {
    await workletBufferFromClient(
      {
        video: "",
        audio: new Float32Array(8).buffer,
        source: "PLAYBACK",
        bufferSize: 8,
        index: 7,
      },
      "unknown-client",
    );

    const [, buff] = pushMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(buff.recordIndex).toBe(7);
    expect("recorderIndex" in buff).toBe(false);
  });
});
