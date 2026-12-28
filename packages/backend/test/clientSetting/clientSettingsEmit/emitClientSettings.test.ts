import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  clientSettingEmit: vi.fn(),
  broadcastFaceDetectStreams: vi.fn(async () => undefined),
  clientState: {
    client: {} as Record<string, { facedetection: boolean; hanged: boolean }>,
  },
}));

vi.mock("../../../src/state", () => ({ clientState: mocks.clientState }));
vi.mock("../../../src/socket/ioEmit", () => ({
  clientSettingEmit: mocks.clientSettingEmit,
}));
vi.mock("../../../src/stream/faceDetectStreams", () => ({
  broadcastFaceDetectStreams: mocks.broadcastFaceDetectStreams,
}));

import { emitClientSettings } from "../../../src/clientSetting/clientSettingsEmit";

describe("emitClientSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clientState.client = {
      c1: { facedetection: true, hanged: false },
      c2: { facedetection: false, hanged: false },
    };
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("facedetection が true なら設定送信後に全端末向けバッファ送信を開始する", () => {
    emitClientSettings("c1");

    expect(mocks.clientSettingEmit).toHaveBeenCalledWith(
      { facedetection: true, hanged: false },
      "c1",
    );
    expect(mocks.broadcastFaceDetectStreams).toHaveBeenCalledTimes(1);
  });

  it("facedetection が false ならバッファ送信を開始しない", () => {
    emitClientSettings("c2");

    expect(mocks.clientSettingEmit).toHaveBeenCalledTimes(1);
    expect(mocks.broadcastFaceDetectStreams).not.toHaveBeenCalled();
  });

  it("broadcast: false なら設定送信のみでバッファ送信を開始しない", () => {
    emitClientSettings("c1", { broadcast: false });

    expect(mocks.clientSettingEmit).toHaveBeenCalledWith(
      { facedetection: true, hanged: false },
      "c1",
    );
    expect(mocks.broadcastFaceDetectStreams).not.toHaveBeenCalled();
  });
});
