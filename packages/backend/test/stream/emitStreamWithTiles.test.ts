import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  clientState: {
    client: {} as Record<string, { projection?: boolean }>,
  },
  streamState: {
    tile: false,
    floating: false,
  },
  tileMeta: vi.fn((source: string, origin?: string) => ({
    tile: true as const,
    key: origin ? `${source}:${origin}` : source,
    position: { top: 0, left: 0, width: 10, height: 10 },
  })),
}));

vi.mock("../../src/state", () => ({
  clientState: mocks.clientState,
  streamState: mocks.streamState,
}));
vi.mock("../../src/clientSetting/tileLayout", () => ({
  tileMeta: mocks.tileMeta,
}));

import { emitStreamWithTiles } from "../../src/stream/emitStreamWithTiles";
import { setProjectMode } from "../../src/project/projectMode";

const emit = vi.fn();

const makeChunk = () => ({
  source: "CHAT",
  audio: new ArrayBuffer(4),
  video: "data:image/jpeg;base64,xxx",
  from: "sender",
  sampleRate: 44100,
  bufferSize: 8192,
});

describe("emitStreamWithTiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setProjectMode(false);
    mocks.streamState.tile = false;
    mocks.streamState.floating = false;
    mocks.clientState.client = {
      p1: { projection: true },
      p2: { projection: true },
      n1: { projection: false },
    };
  });

  afterEach(() => {
    setProjectMode(false);
  });

  test("TILE 無効時は通常チャンクだけを送出する", () => {
    const chunk = makeChunk();
    emitStreamWithTiles("CHAT", chunk, "n1", emit);

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(chunk, "n1");
  });

  test("プロジェクトモードで宛先が非 project の場合は全 project へ画像のみ mirror", () => {
    setProjectMode(true);
    const chunk = makeChunk();
    emitStreamWithTiles("CHAT", chunk, "n1", emit);

    expect(emit).toHaveBeenCalledTimes(3);
    expect(emit.mock.calls[0][0]).toBe(chunk);
    expect(emit.mock.calls[0][1]).toBe("n1");

    const mirrorArgs = emit.mock.calls.slice(1);
    for (const [payload, id] of mirrorArgs) {
      expect(payload.tile).toBe(true);
      expect(payload.mirror).toBe(true);
      expect(payload.audio).toBeUndefined();
      expect(payload.video).toBe(chunk.video);
      expect(["p1", "p2"]).toContain(id);
    }
  });

  test("プロジェクトモードで宛先が project の場合は音声+TILE+request、他 project へ mirror", () => {
    setProjectMode(true);
    const chunk = makeChunk();
    emitStreamWithTiles("CHAT", chunk, "p1", emit);

    expect(emit).toHaveBeenCalledTimes(2);
    const combined = emit.mock.calls.find(([, id]) => id === "p1")?.[0];
    expect(combined.audio).toBeDefined();
    expect(combined.tile).toBe(true);
    expect(combined.request).toBe(true);
    expect(combined.mirror).toBeUndefined();

    const mirror = emit.mock.calls.find(([, id]) => id === "p2")?.[0];
    expect(mirror.audio).toBeUndefined();
    expect(mirror.mirror).toBe(true);
  });

  test("project モード OFF + TILE ON は従来どおり先頭の projection 1 台のみ", () => {
    mocks.streamState.tile = true;
    const chunk = makeChunk();
    emitStreamWithTiles("CHAT", chunk, "n1", emit);

    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit.mock.calls[0][0]).toBe(chunk);
    expect(emit.mock.calls[0][1]).toBe("n1");
    expect(emit.mock.calls[1][1]).toBe("p1");
    expect(emit.mock.calls[1][0].mirror).toBe(true);
  });
});
