import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { execStreamPreparationMock, stringEmitMock, positionsMock } = vi.hoisted(
  () => ({
    execStreamPreparationMock: vi.fn(async () => undefined),
    stringEmitMock: vi.fn(),
    positionsMock: vi.fn(async () => [] as number[]),
  }),
);

vi.mock("../../src/cmd/execStreamPreparation", () => ({
  execStreamPreparation: execStreamPreparationMock,
}));
vi.mock("../../src/state", () => ({
  clientState: {
    client: {
      c1: { stream: true },
      c2: { stream: true },
      noStream: { stream: false },
    },
  },
}));
vi.mock("../../src/data", () => ({
  streamsRedis: {
    getPositionsByRecorderIndex: positionsMock,
  },
}));
vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: stringEmitMock,
}));

import { splitPlaybackWithIndex } from "../../src/cmd/splitSpace/splitPlaybackWithIndex";

describe("splitPlaybackWithIndex", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Math, "random").mockReturnValue(0);
    positionsMock.mockResolvedValue([0, 1, 2]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("指定端末のバッファ数を使って recorderIndex 付きで再生を開始する", async () => {
    await splitPlaybackWithIndex(2);

    expect(positionsMock).toHaveBeenCalledWith("PLAYBACK", 2);
    expect(execStreamPreparationMock).toHaveBeenCalledWith(
      "PLAYBACK",
      "c1",
      undefined,
      undefined,
      undefined,
      "c1",
      2,
    );
    expect(stringEmitMock).toHaveBeenCalledWith("PLAYBACK 2: 3 buffers", true);
  });

  test("該当バッファが無ければ再生を開始せずメッセージを出す", async () => {
    positionsMock.mockResolvedValue([]);

    await splitPlaybackWithIndex(1);

    expect(execStreamPreparationMock).not.toHaveBeenCalled();
    expect(stringEmitMock).toHaveBeenCalledWith("NO BUFFER: PLAYBACK 1", true);
  });

  test.each([-1, 1.5, Number.NaN])(
    "不正な端末 index (%s) は再生しない",
    async (value) => {
      await splitPlaybackWithIndex(value);

      expect(positionsMock).not.toHaveBeenCalled();
      expect(execStreamPreparationMock).not.toHaveBeenCalled();
      expect(stringEmitMock).toHaveBeenCalledWith(
        expect.stringContaining("invalid client index"),
        true,
      );
    },
  );
});
