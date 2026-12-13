import { beforeEach, describe, expect, test, vi } from "vitest";

const {
  swiftMock,
  sidecarMaskMock,
  sidecarHealthMock,
  SidecarClientMock,
} = vi.hoisted(() => {
  const sidecarMaskMock = vi.fn();
  const sidecarHealthMock = vi.fn();
  const SidecarClientMock = vi.fn(function (
    this: { health: typeof sidecarHealthMock; mask: typeof sidecarMaskMock },
  ) {
    this.health = sidecarHealthMock;
    this.mask = sidecarMaskMock;
  });
  return {
    swiftMock: {
      ensureReady: vi.fn(),
      maskImage: vi.fn(),
    },
    sidecarMaskMock,
    sidecarHealthMock,
    SidecarClientMock,
  };
});

vi.mock("../../src/removeFaceImage", () => ({
  removeFaceImageService: swiftMock,
}));
vi.mock("../../src/faceMask/sidecarClient", () => ({
  FaceMaskSidecarClient: SidecarClientMock,
  FaceMaskSidecarError: class FaceMaskSidecarErrorMock extends Error {
    readonly code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  },
}));

import type { FaceMaskProviderConfig } from "../../src/faceMask/config";
import { createFaceMaskProvider } from "../../src/faceMask/provider";

const baseConfig: FaceMaskProviderConfig = {
  provider: "sidecar",
  sidecarUrl: "http://sidecar",
  sidecarToken: "secret",
  sidecarTimeoutMs: 1000,
  jpegQuality: 80,
  upperArchInset: 0.3,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createFaceMaskProvider", () => {
  test("swift は removeFaceImageService をラップする", async () => {
    swiftMock.ensureReady.mockResolvedValue(undefined);
    swiftMock.maskImage.mockResolvedValue({
      base64: "BBBB",
      facesDetected: 1,
      processingMs: 2,
      width: 640,
      height: 360,
    });
    const provider = createFaceMaskProvider({
      ...baseConfig,
      provider: "swift",
    });

    await provider.ensureReady();
    const result = await provider.mask({
      base64: "AAAA",
      requestId: "req-1",
      mimeType: "image/jpeg",
    });

    expect(swiftMock.ensureReady).toHaveBeenCalledTimes(1);
    expect(swiftMock.maskImage).toHaveBeenCalledWith({
      base64: "AAAA",
      requestId: "req-1",
      mimeType: "image/jpeg",
    });
    expect(result).toMatchObject({
      masked: true,
      imageBase64: "BBBB",
      facesDetected: 1,
      processingMs: 2,
      width: 640,
      height: 360,
    });
  });

  test("sidecar は HTTP クライアントへ設定とオプションを渡す", async () => {
    sidecarHealthMock.mockResolvedValue(true);
    sidecarMaskMock.mockResolvedValue({
      facesDetected: 0,
      masked: false,
      processingMs: 1,
    });
    const provider = createFaceMaskProvider(baseConfig);

    await provider.ensureReady();
    const result = await provider.mask({
      base64: "AAAA",
      requestId: "req-2",
      mimeType: "image/jpeg",
    });

    expect(SidecarClientMock).toHaveBeenCalledWith(
      "http://sidecar",
      "secret",
      1000,
    );
    expect(sidecarHealthMock).toHaveBeenCalledTimes(1);
    expect(sidecarMaskMock).toHaveBeenCalledWith({
      base64: "AAAA",
      requestId: "req-2",
      upperArchInset: 0.3,
      jpegQuality: 80,
    });
    expect(result).toMatchObject({
      masked: false,
      facesDetected: 0,
      processingMs: 1,
    });
  });

  test("sidecar が unhealthy なら SIDECAR_UNAVAILABLE", async () => {
    sidecarHealthMock.mockResolvedValue(false);
    const provider = createFaceMaskProvider(baseConfig);

    await expect(provider.ensureReady()).rejects.toMatchObject({
      code: "SIDECAR_UNAVAILABLE",
    });
  });
});
