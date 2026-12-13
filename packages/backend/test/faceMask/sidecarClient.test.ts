import { beforeEach, describe, expect, test, vi } from "vitest";

const { axiosMock } = vi.hoisted(() => ({
  axiosMock: {
    get: vi.fn(),
    post: vi.fn(),
    isAxiosError: vi.fn(
      (value: unknown) =>
        typeof value === "object" &&
        value !== null &&
        (value as { isAxiosError?: boolean }).isAxiosError === true,
    ),
  },
}));

vi.mock("axios", () => ({ default: axiosMock }));

import { FaceMaskSidecarClient } from "../../src/faceMask/sidecarClient";

const input = {
  base64: "AAAA",
  requestId: "test-1",
};

describe("FaceMaskSidecarClient", () => {
  let client: FaceMaskSidecarClient;

  beforeEach(() => {
    vi.clearAllMocks();
    axiosMock.post.mockReset();
    axiosMock.get.mockReset();
    client = new FaceMaskSidecarClient("http://sidecar", null, 1000);
  });

  test("health は ok と protocolVersion を確認する", async () => {
    axiosMock.get.mockResolvedValueOnce({
      status: 200,
      data: { ok: true, protocolVersion: 1 },
    });
    await expect(client.health()).resolves.toBe(true);

    axiosMock.get.mockResolvedValueOnce({
      status: 200,
      data: { ok: true, protocolVersion: 2 },
    });
    await expect(client.health()).resolves.toBe(false);

    axiosMock.get.mockRejectedValueOnce(new Error("connection refused"));
    await expect(client.health()).resolves.toBe(false);
  });

  test("成功レスポンスを結果へ変換する", async () => {
    axiosMock.post.mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        protocolVersion: 1,
        facesDetected: 1,
        masked: true,
        image: {
          mimeType: "image/jpeg",
          base64: "BBBB",
          width: 640,
          height: 360,
        },
        processingMs: 12.5,
      },
    });

    await expect(client.mask(input)).resolves.toMatchObject({
      facesDetected: 1,
      masked: true,
      imageBase64: "BBBB",
      width: 640,
      height: 360,
      processingMs: 12.5,
    });
  });

  test("顔0件は masked=false として扱う", async () => {
    axiosMock.post.mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        protocolVersion: 1,
        facesDetected: 0,
        masked: false,
        processingMs: 1,
      },
    });

    await expect(client.mask(input)).resolves.toMatchObject({
      facesDetected: 0,
      masked: false,
      imageBase64: undefined,
    });
  });

  test("4xxは恒久エラーとしてコードを保持する", async () => {
    axiosMock.post.mockRejectedValue({
      isAxiosError: true,
      code: "ERR_BAD_REQUEST",
      message: "Request failed with status code 422",
      response: {
        status: 422,
        data: {
          error: { code: "DECODE_FAILED", message: "bad image" },
        },
      },
    });

    await expect(client.mask(input)).rejects.toMatchObject({
      code: "DECODE_FAILED",
      permanent: true,
    });
  });

  test("5xxとネットワークエラーは SIDECAR_UNAVAILABLE にする", async () => {
    axiosMock.post.mockRejectedValueOnce({
      isAxiosError: true,
      code: "ERR_BAD_RESPONSE",
      message: "server error",
      response: { status: 500, data: {} },
    });
    await expect(client.mask(input)).rejects.toMatchObject({
      code: "SIDECAR_UNAVAILABLE",
      permanent: false,
    });

    axiosMock.post.mockRejectedValueOnce({
      isAxiosError: true,
      code: "ECONNREFUSED",
      message: "connect ECONNREFUSED",
    });
    await expect(client.mask(input)).rejects.toMatchObject({
      code: "SIDECAR_UNAVAILABLE",
      permanent: false,
    });
  });

  test("401 は UNAUTHORIZED を保持する", async () => {
    axiosMock.post.mockRejectedValue({
      isAxiosError: true,
      code: "ERR_BAD_REQUEST",
      message: "unauthorized",
      response: {
        status: 401,
        data: { error: { code: "UNAUTHORIZED", message: "token required" } },
      },
    });

    await expect(client.mask(input)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      permanent: false,
    });
  });

  test("options と Authorization を送る", async () => {
    axiosMock.post.mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        protocolVersion: 1,
        facesDetected: 0,
        masked: false,
        processingMs: 1,
      },
    });
    const tokenClient = new FaceMaskSidecarClient(
      "http://sidecar",
      "secret",
      1000,
    );

    await tokenClient.mask({
      ...input,
      upperArchInset: 0.2,
      jpegQuality: 90,
    });

    const [, body, config] = axiosMock.post.mock.calls[0];
    expect(body).toMatchObject({
      protocolVersion: 1,
      requestId: "test-1",
      image: { mimeType: "image/jpeg", base64: "AAAA" },
      rotation: 0,
      options: { upperArchInset: 0.2, jpegQuality: 90 },
    });
    expect((config as { headers: Record<string, string> }).headers).toMatchObject({
      authorization: "Bearer secret",
    });
  });

  test("masked=true なのに画像が無い応答は拒否する", async () => {
    axiosMock.post.mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        protocolVersion: 1,
        facesDetected: 1,
        masked: true,
        processingMs: 1,
      },
    });

    await expect(client.mask(input)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });
});
