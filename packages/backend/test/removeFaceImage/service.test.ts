import { afterEach, describe, expect, test } from "vitest";
import type { RemoveFaceImageConfig } from "../../src/removeFaceImage/config";
import { RemoveFaceImageService } from "../../src/removeFaceImage/service";
import {
  createFakeBinary,
  type FakeMode,
} from "./fakeBinary";

const makeConfig = (
  binaryPath: string,
  overrides: Partial<RemoveFaceImageConfig> = {},
): RemoveFaceImageConfig => ({
  enabled: true,
  binaryPath,
  timeoutMs: 2000,
  maxInputBytes: 32 * 1024 * 1024,
  maxBase64Bytes: 28 * 1024 * 1024,
  maxResponseBytes: 36 * 1024 * 1024,
  concurrency: 1,
  maxQueue: 2,
  protocolVersion: 1,
  ...overrides,
});

const fakeBinaries: Array<{ cleanup: () => void }> = [];

const makeService = (
  mode: FakeMode,
  overrides: Partial<RemoveFaceImageConfig> = {},
) => {
  const fake = createFakeBinary(mode);
  fakeBinaries.push(fake);
  return new RemoveFaceImageService(makeConfig(fake.binaryPath, overrides));
};

afterEach(() => {
  for (const fake of fakeBinaries.splice(0)) fake.cleanup();
});

describe("RemoveFaceImageService", () => {
  test("Swift の成功レスポンスを返す", async () => {
    const service = makeService("success");

    const result = await service.maskImage({
      base64: "aGVsbG8=",
      mimeType: "image/jpeg",
      requestId: "req-success",
    });

    expect(result).toMatchObject({
      requestId: "req-success",
      mimeType: "image/jpeg",
      base64: "ZmFrZQ==",
      width: 100,
      height: 50,
      facesDetected: 1,
      processingMs: 5,
    });
  });

  test("Swift のエラーコードを HTTP 用エラーへ変換する", async () => {
    const service = makeService("swift-error");

    await expect(
      service.maskImage({
        base64: "aGVsbG8=",
        mimeType: "image/jpeg",
        requestId: "req-error",
      }),
    ).rejects.toMatchObject({
      code: "DECODE_FAILED",
      httpStatus: 422,
    });
  });

  test("タイムアウト時に TIMEOUT を返す", async () => {
    const service = makeService("timeout", { timeoutMs: 100 });

    await expect(
      service.maskImage({
        base64: "aGVsbG8=",
        mimeType: "image/jpeg",
        requestId: "req-timeout",
      }),
    ).rejects.toMatchObject({
      code: "TIMEOUT",
      httpStatus: 504,
    });
  });

  test("プロトコル不一致を拒否する", async () => {
    const service = makeService("protocol-mismatch");

    await expect(service.ensureReady()).rejects.toMatchObject({
      code: "PROTOCOL_MISMATCH",
      httpStatus: 503,
    });
  });

  test("無効化時は Swift を起動しない", async () => {
    const service = makeService("success", { enabled: false });

    await expect(
      service.maskImage({
        base64: "aGVsbG8=",
        mimeType: "image/jpeg",
      }),
    ).rejects.toMatchObject({
      code: "DISABLED",
      httpStatus: 503,
    });
  });

  test("バイナリ不在を拒否する", async () => {
    const service = new RemoveFaceImageService(
      makeConfig("/tmp/does-not-exist-remove-faces"),
    );

    await expect(service.ensureReady()).rejects.toMatchObject({
      code: "BINARY_NOT_EXECUTABLE",
      httpStatus: 503,
    });
  });
});
