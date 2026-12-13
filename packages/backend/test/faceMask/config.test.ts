import { describe, expect, test } from "vitest";
import { loadFaceMaskProviderConfig } from "../../src/faceMask/config";

describe("loadFaceMaskProviderConfig", () => {
  test("既定は sidecar", () => {
    const config = loadFaceMaskProviderConfig({});

    expect(config).toMatchObject({
      provider: "sidecar",
      sidecarUrl: "http://127.0.0.1:8091",
      sidecarToken: null,
      sidecarTimeoutMs: 10000,
      jpegQuality: 90,
      upperArchInset: 0.2,
    });
  });

  test("FACEMASK_PROVIDER=swift で swift を選択する", () => {
    expect(
      loadFaceMaskProviderConfig({ FACEMASK_PROVIDER: "swift" }).provider,
    ).toBe("swift");
    expect(
      loadFaceMaskProviderConfig({ FACEMASK_PROVIDER: " SWIFT " }).provider,
    ).toBe("swift");
  });

  test("不正な provider は sidecar にフォールバックする", () => {
    expect(
      loadFaceMaskProviderConfig({ FACEMASK_PROVIDER: "unknown" }).provider,
    ).toBe("sidecar");
  });

  test("sidecar 設定を環境変数から読み出す", () => {
    const config = loadFaceMaskProviderConfig({
      FACEMASK_PROVIDER: "sidecar",
      FACE_MASK_SIDECAR_URL: "http://127.0.0.1:9000///",
      FACE_MASK_SIDECAR_TOKEN: " secret ",
      FACE_MASK_TIMEOUT_MS: "5000",
      FACE_MASK_JPEG_QUALITY: "80",
      FACE_MASK_UPPER_ARCH_INSET: "0.3",
    });

    expect(config).toMatchObject({
      provider: "sidecar",
      sidecarUrl: "http://127.0.0.1:9000",
      sidecarToken: "secret",
      sidecarTimeoutMs: 5000,
      jpegQuality: 80,
      upperArchInset: 0.3,
    });
  });

  test("JPEG品質と upperArchInset を clamp する", () => {
    expect(
      loadFaceMaskProviderConfig({ FACE_MASK_JPEG_QUALITY: "150" }).jpegQuality,
    ).toBe(100);
    expect(
      loadFaceMaskProviderConfig({ FACE_MASK_JPEG_QUALITY: "0" }).jpegQuality,
    ).toBe(90);
    expect(
      loadFaceMaskProviderConfig({ FACE_MASK_UPPER_ARCH_INSET: "-1" })
        .upperArchInset,
    ).toBe(0);
    expect(
      loadFaceMaskProviderConfig({ FACE_MASK_UPPER_ARCH_INSET: "1" })
        .upperArchInset,
    ).toBe(0.45);
  });
});
