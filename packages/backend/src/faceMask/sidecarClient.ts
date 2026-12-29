import axios from "axios";

export type FaceMaskSidecarInput = {
  base64: string;
  requestId: string;
  rotation?: 0 | 90 | 270;
  upperArchInset?: number;
  jpegQuality?: number;
};

export type FaceMaskSidecarResult = {
  facesDetected: number;
  masked: boolean;
  imageBase64?: string;
  width?: number;
  height?: number;
  processingMs: number;
};

export class FaceMaskSidecarError extends Error {
  readonly code: string;
  // 413（サイズ超過）/ 422（デコード不能など）は画像固有の恒久エラー。
  // 400/401/403/415などは設定・リクエスト不整合の可能性があるため再試行対象。
  readonly permanent: boolean;

  constructor(code: string, message: string, permanent = false) {
    super(message);
    this.name = "FaceMaskSidecarError";
    this.code = code;
    this.permanent = permanent;
  }
}

const isRecord = (value: unknown): value is Record<string, any> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export class FaceMaskSidecarClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string | null,
    private readonly timeoutMs: number,
  ) {}

  async health(): Promise<boolean> {
    try {
      const response = await axios.get(`${this.baseUrl}/health`, {
        timeout: this.timeoutMs,
      });
      return (
        response.status === 200 &&
        response.data?.ok === true &&
        response.data?.protocolVersion === 1
      );
    } catch {
      return false;
    }
  }

  async mask(input: FaceMaskSidecarInput): Promise<FaceMaskSidecarResult> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (this.token) headers.authorization = `Bearer ${this.token}`;

    let response;
    try {
      response = await axios.post(
        `${this.baseUrl}/v1/mask`,
        {
          protocolVersion: 1,
          requestId: input.requestId,
          image: {
            mimeType: "image/jpeg",
            base64: input.base64,
          },
          rotation: input.rotation ?? 0,
          options: {
            ...(input.upperArchInset !== undefined
              ? { upperArchInset: input.upperArchInset }
              : {}),
            ...(input.jpegQuality !== undefined
              ? { jpegQuality: input.jpegQuality }
              : {}),
          },
        },
        {
          timeout: this.timeoutMs,
          headers,
          maxBodyLength: 32 * 1024 * 1024,
          maxContentLength: 36 * 1024 * 1024,
        },
      );
    } catch (error) {
      if (!axios.isAxiosError(error)) {
        throw new FaceMaskSidecarError(
          "SIDECAR_UNAVAILABLE",
          "sidecar request failed",
        );
      }
      const status = error.response?.status;
      const responseData = error.response?.data;
      const bodyError =
        isRecord(responseData) && isRecord(responseData.error)
          ? responseData.error
          : null;
      const code =
        typeof bodyError?.code === "string"
          ? bodyError.code
          : status !== undefined && status >= 400 && status < 500
            ? "SIDECAR_REQUEST_REJECTED"
            : "SIDECAR_UNAVAILABLE";
      const message =
        typeof bodyError?.message === "string"
          ? bodyError.message
          : `${error.code ?? "HTTP_ERROR"}: ${error.message}`;
      const permanent = status === 413 || status === 422;
      throw new FaceMaskSidecarError(code, message, permanent);
    }

    const data: unknown = response.data;
    const result = isRecord(data) ? data : null;
    if (!result || result.ok !== true) {
      const error = isRecord(result?.error) ? result.error : {};
      const code =
        typeof error.code === "string" ? error.code : "INVALID_RESPONSE";
      const message =
        typeof error.message === "string"
          ? error.message
          : "sidecar returned an error";
      throw new FaceMaskSidecarError(code, message);
    }
    if (result.protocolVersion !== 1) {
      throw new FaceMaskSidecarError(
        "PROTOCOL_MISMATCH",
        "sidecar protocolVersion does not match",
      );
    }
    if (
      !isFiniteNumber(result.facesDetected) ||
      result.facesDetected < 0 ||
      typeof result.masked !== "boolean" ||
      !isFiniteNumber(result.processingMs) ||
      result.processingMs < 0
    ) {
      throw new FaceMaskSidecarError(
        "INVALID_RESPONSE",
        "sidecar response has invalid fields",
      );
    }

    const image = isRecord(result.image) ? result.image : null;
    if (result.masked === true) {
      if (
        !image ||
        image.mimeType !== "image/jpeg" ||
        typeof image.base64 !== "string" ||
        image.base64.length === 0
      ) {
        throw new FaceMaskSidecarError(
          "INVALID_RESPONSE",
          "sidecar response is missing image data",
        );
      }
    }

    return {
      facesDetected: result.facesDetected,
      masked: result.masked,
      imageBase64: image?.base64 as string | undefined,
      width: isFiniteNumber(image?.width) ? image.width : undefined,
      height: isFiniteNumber(image?.height) ? image.height : undefined,
      processingMs: result.processingMs,
    };
  }
}
