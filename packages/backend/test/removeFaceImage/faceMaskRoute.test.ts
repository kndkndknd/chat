import { describe, expect, test, vi } from "vitest";
import { RemoveFaceImageError } from "../../src/removeFaceImage/errors";
import { createFaceMaskHandler } from "../../src/removeFaceImage/faceMaskRoute";

const makeResponse = () => {
  const res: any = {
    headersSent: false,
    set: vi.fn(),
    status: vi.fn(),
    json: vi.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
};

describe("faceMaskHandler", () => {
  test("サービス結果を JSON で返す", async () => {
    const getSnapshot = vi.fn(async () => ({
      base64: "aGVsbG8=",
      mimeType: "image/jpeg" as const,
      timestamp: 1234,
    }));
    const maskImage = vi.fn(async () => ({
      requestId: "req-route",
      base64: "ZmFrZQ==",
      mimeType: "image/jpeg" as const,
      width: 100,
      height: 50,
      facesDetected: 1,
      processingMs: 5,
      warnings: [],
    }));
    const handler = createFaceMaskHandler({
      maxBase64Bytes: 1024,
      getSnapshot,
      maskImage,
    });
    const req: any = { body: { requestId: "req-route" } };
    const res = makeResponse();

    await handler(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      ok: true,
      requestId: "req-route",
      image: {
        mimeType: "image/jpeg",
        base64: "ZmFrZQ==",
        width: 100,
        height: 50,
      },
      facesDetected: 1,
      processingMs: 5,
      snapshotTimestamp: 1234,
    });
  });

  test("スナップショット不在を 409 に変換する", async () => {
    const handler = createFaceMaskHandler({
      maxBase64Bytes: 1024,
      getSnapshot: vi.fn(async () => {
        throw new RemoveFaceImageError(
          "SNAPSHOT_NOT_FOUND",
          "no snapshot",
        );
      }),
      maskImage: vi.fn(),
    });
    const req: any = { body: {} };
    const res = makeResponse();

    await handler(req, res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: false,
        error: expect.objectContaining({ code: "SNAPSHOT_NOT_FOUND" }),
      }),
    );
  });

  test("不正な requestId を 400 に変換する", async () => {
    const maskImage = vi.fn();
    const handler = createFaceMaskHandler({
      maxBase64Bytes: 1024,
      getSnapshot: vi.fn(),
      maskImage,
    });
    const req: any = { body: { requestId: 123 } };
    const res = makeResponse();

    await handler(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(maskImage).not.toHaveBeenCalled();
  });
});
