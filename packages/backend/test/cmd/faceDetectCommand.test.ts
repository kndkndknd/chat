import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stringEmit: vi.fn(),
  emitClientSettings: vi.fn(),
  broadcastFaceDetectStreams: vi.fn(async () => undefined),
  resetFaceDetectFailures: vi.fn(),
  cleanupFaceDetectResources: vi.fn(),
  clientState: {
    client: {} as Record<
      string,
      { facedetection: boolean; hanged: boolean }
    >,
  },
}));

vi.mock("../../src/state", () => ({ clientState: mocks.clientState }));
vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: mocks.stringEmit,
}));
vi.mock("../../src/clientSetting/clientSettingsEmit", () => ({
  emitClientSettings: mocks.emitClientSettings,
}));
vi.mock("../../src/stream/faceDetectStreams", () => ({
  broadcastFaceDetectStreams: mocks.broadcastFaceDetectStreams,
}));
vi.mock("../../src/scenario/faceDetectOwnership", () => ({
  resetFaceDetectFailures: mocks.resetFaceDetectFailures,
  cleanupFaceDetectResources: mocks.cleanupFaceDetectResources,
}));

import {
  setAllFaceDetection,
  setFaceDetection,
  toggleFaceDetection,
} from "../../src/cmd/faceDetectCommand";

describe("faceDetectCommand", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clientState.client = {
      c1: { facedetection: false, hanged: false },
      c2: { facedetection: true, hanged: false },
    };
  });

  it("setFaceDetection は未登録クライアントでは切り替えない", () => {
    setFaceDetection("missing", true);

    expect(mocks.emitClientSettings).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "FACEDETECT: client is not registered",
      true,
      "missing",
    );
  });

  it("toggleFaceDetection は対象クライアントの顔認識をトグルして表示する", () => {
    toggleFaceDetection("c1");

    expect(mocks.clientState.client.c1.facedetection).toBe(true);
    expect(mocks.resetFaceDetectFailures).toHaveBeenCalledWith("c1");
    expect(mocks.cleanupFaceDetectResources).not.toHaveBeenCalled();
    expect(mocks.emitClientSettings).toHaveBeenCalledWith("c1");
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "FACEDETECT true",
      true,
      "c1",
    );

    toggleFaceDetection("c1");

    expect(mocks.clientState.client.c1.facedetection).toBe(false);
    expect(mocks.cleanupFaceDetectResources).toHaveBeenCalledWith("c1");
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "FACEDETECT false",
      true,
      "c1",
    );
  });

  it("setAllFaceDetection(true) は全端末の顔認識を開始し、バッファ送信は1回だけ行う", () => {
    mocks.clientState.client.c3 = { facedetection: false, hanged: true };

    setAllFaceDetection(true);

    expect(mocks.clientState.client.c1.facedetection).toBe(true);
    expect(mocks.clientState.client.c2.facedetection).toBe(true);
    expect(mocks.clientState.client.c3.facedetection).toBe(true);

    for (const id of ["c1", "c2", "c3"]) {
      expect(mocks.resetFaceDetectFailures).toHaveBeenCalledWith(id);
      expect(mocks.emitClientSettings).toHaveBeenCalledWith(id, {
        broadcast: false,
      });
      expect(mocks.stringEmit).toHaveBeenCalledWith(
        "FACEDETECT true",
        true,
        id,
      );
    }
    expect(mocks.cleanupFaceDetectResources).not.toHaveBeenCalled();
    expect(mocks.broadcastFaceDetectStreams).toHaveBeenCalledTimes(1);
  });

  it("setAllFaceDetection(false) は全端末の顔認識を停止し、バッファ送信しない", () => {
    mocks.clientState.client.c1 = { facedetection: true, hanged: false };
    mocks.clientState.client.c2 = { facedetection: false, hanged: false };

    setAllFaceDetection(false);

    expect(mocks.clientState.client.c1.facedetection).toBe(false);
    expect(mocks.clientState.client.c2.facedetection).toBe(false);

    for (const id of ["c1", "c2"]) {
      expect(mocks.cleanupFaceDetectResources).toHaveBeenCalledWith(id);
      expect(mocks.emitClientSettings).toHaveBeenCalledWith(id, {
        broadcast: false,
      });
      expect(mocks.stringEmit).toHaveBeenCalledWith(
        "FACEDETECT false",
        true,
        id,
      );
    }
    expect(mocks.resetFaceDetectFailures).not.toHaveBeenCalled();
    expect(mocks.broadcastFaceDetectStreams).not.toHaveBeenCalled();
  });

  it("setAllFaceDetection は対象クライアントが無ければ何もしない", () => {
    mocks.clientState.client = {};

    setAllFaceDetection(true);
    setAllFaceDetection(false);

    expect(mocks.emitClientSettings).not.toHaveBeenCalled();
    expect(mocks.stringEmit).not.toHaveBeenCalled();
    expect(mocks.broadcastFaceDetectStreams).not.toHaveBeenCalled();
  });
});
