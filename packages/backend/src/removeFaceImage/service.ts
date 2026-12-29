import { randomUUID } from "crypto";
import * as fs from "fs";
import type { RemoveFaceImageConfig } from "./config";
import { RemoveFaceImageError } from "./errors";
import { runRemoveFaceProcess } from "./spawnClient";
import type {
  RemoveFaceImageInput,
  RemoveFaceImageResult,
  RemoveFaceImageStatus,
} from "./types";

const PROBE_TIMEOUT_MS = 5_000;
const PROBE_MAX_STDOUT_BYTES = 1024 * 1024;

const isRecord = (value: unknown): value is Record<string, any> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

const mapSwiftErrorCode = (
  code: string,
): "PROTOCOL_MISMATCH" | "UNSUPPORTED_MIME_TYPE" | "DECODE_FAILED" |
  "INPUT_TOO_LARGE" | "IMAGE_TOO_LARGE" | "INVALID_REQUEST" |
  "INVALID_RESPONSE" | "PROCESS_FAILED" => {
  switch (code) {
    case "UNSUPPORTED_PROTOCOL_VERSION":
      return "PROTOCOL_MISMATCH";
    case "UNSUPPORTED_MIME_TYPE":
      return "UNSUPPORTED_MIME_TYPE";
    case "DECODE_FAILED":
      return "DECODE_FAILED";
    case "INPUT_TOO_LARGE":
      return "INPUT_TOO_LARGE";
    case "IMAGE_TOO_LARGE":
      return "IMAGE_TOO_LARGE";
    case "INVALID_REQUEST":
      return "INVALID_REQUEST";
    case "BAD_JSON":
      return "INVALID_RESPONSE";
    default:
      return "PROCESS_FAILED";
  }
};

export class RemoveFaceImageService {
  private readonly config: RemoveFaceImageConfig;
  private readyPromise: Promise<void> | null = null;
  private probedVersion: string | undefined;
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(config: RemoveFaceImageConfig) {
    this.config = config;
  }

  getConfig(): RemoveFaceImageConfig {
    return this.config;
  }

  status(): RemoveFaceImageStatus {
    if (process.platform !== "darwin") {
      return { available: false, reason: "macOS is required" };
    }
    if (!this.config.enabled) {
      return { available: false, reason: "REMOVE_FACE_ENABLED is false" };
    }
    if (!this.config.binaryPath) {
      return { available: false, reason: "REMOVE_FACE_BIN is not configured" };
    }
    try {
      fs.accessSync(this.config.binaryPath, fs.constants.X_OK);
    } catch {
      return {
        available: false,
        reason: "REMOVE_FACE_BIN is not executable",
      };
    }
    return {
      available: true,
      version: this.probedVersion,
      protocolVersion: this.config.protocolVersion,
    };
  }

  async ensureReady(): Promise<void> {
    if (process.platform !== "darwin") {
      throw new RemoveFaceImageError(
        "UNSUPPORTED_PLATFORM",
        "remove-faces image mode requires macOS",
      );
    }
    if (!this.config.enabled) {
      throw new RemoveFaceImageError(
        "DISABLED",
        "remove-faces image mode is disabled",
      );
    }
    if (!this.config.binaryPath) {
      throw new RemoveFaceImageError(
        "BINARY_NOT_FOUND",
        "REMOVE_FACE_BIN is not configured",
      );
    }
    if (!this.readyPromise) {
      this.readyPromise = this.probe().catch((error) => {
        this.readyPromise = null;
        throw error;
      });
    }
    return this.readyPromise;
  }

  private async probe(): Promise<void> {
    const binaryPath = this.config.binaryPath;
    if (!binaryPath) {
      throw new RemoveFaceImageError(
        "BINARY_NOT_FOUND",
        "REMOVE_FACE_BIN is not configured",
      );
    }
    try {
      fs.accessSync(binaryPath, fs.constants.X_OK);
    } catch {
      throw new RemoveFaceImageError(
        "BINARY_NOT_EXECUTABLE",
        "remove-faces binary is not executable",
      );
    }

    const result = await runRemoveFaceProcess(
      binaryPath,
      ["image", "--version"],
      null,
      PROBE_TIMEOUT_MS,
      PROBE_MAX_STDOUT_BYTES,
    );
    if (result.code !== 0) {
      console.error(
        `[removeFaceImage] version probe failed code=${result.code} stderr=${result.stderr.slice(-500)}`,
      );
      throw new RemoveFaceImageError(
        "BINARY_NOT_EXECUTABLE",
        "remove-faces version probe failed",
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(result.stdout.toString("utf8"));
    } catch {
      throw new RemoveFaceImageError(
        "PROTOCOL_MISMATCH",
        "remove-faces version response is not valid JSON",
      );
    }
    if (!isRecord(parsed) || parsed.protocolVersion !== this.config.protocolVersion) {
      throw new RemoveFaceImageError(
        "PROTOCOL_MISMATCH",
        "remove-faces protocol version does not match",
      );
    }
    if (typeof parsed.version === "string") {
      this.probedVersion = parsed.version;
    }
  }

  private async acquire(): Promise<() => void> {
    if (this.active < this.config.concurrency) {
      this.active += 1;
      return () => this.release();
    }
    if (this.waiters.length >= this.config.maxQueue) {
      throw new RemoveFaceImageError(
        "BUSY",
        "remove-faces image service is busy",
      );
    }
    await new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.active += 1;
        resolve();
      });
    });
    return () => this.release();
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiters.shift();
    if (next) next();
  }

  async maskImage(input: RemoveFaceImageInput): Promise<RemoveFaceImageResult> {
    await this.ensureReady();

    if (input.mimeType !== "image/jpeg") {
      throw new RemoveFaceImageError(
        "UNSUPPORTED_MIME_TYPE",
        "only image/jpeg is supported",
      );
    }
    if (!input.base64) {
      throw new RemoveFaceImageError(
        "INVALID_REQUEST",
        "image base64 is required",
      );
    }
    if (Buffer.byteLength(input.base64, "utf8") > this.config.maxBase64Bytes) {
      throw new RemoveFaceImageError(
        "INPUT_TOO_LARGE",
        "image base64 exceeds the size limit",
      );
    }

    const requestId = input.requestId ?? randomUUID();
    if (!requestId || requestId.length > 128) {
      throw new RemoveFaceImageError(
        "INVALID_REQUEST",
        "requestId must be between 1 and 128 characters",
      );
    }

    const payload = {
      protocolVersion: this.config.protocolVersion,
      requestId,
      image: {
        mimeType: "image/jpeg" as const,
        base64: input.base64,
      },
      ...(input.minConfidence !== undefined
        ? { options: { minConfidence: input.minConfidence } }
        : {}),
    };
    const payloadJSON = JSON.stringify(payload);
    if (Buffer.byteLength(payloadJSON, "utf8") > this.config.maxInputBytes) {
      throw new RemoveFaceImageError(
        "INPUT_TOO_LARGE",
        "image request exceeds the input size limit",
      );
    }

    const release = await this.acquire();
    try {
      const binaryPath = this.config.binaryPath;
      if (!binaryPath) {
        throw new RemoveFaceImageError(
          "BINARY_NOT_FOUND",
          "REMOVE_FACE_BIN is not configured",
        );
      }
      const result = await runRemoveFaceProcess(
        binaryPath,
        ["image", "--stdio"],
        payloadJSON,
        this.config.timeoutMs,
        this.config.maxResponseBytes,
      );
      if (result.code !== 0) {
        console.error(
          `[removeFaceImage] process failed requestId=${requestId} code=${result.code} stderr=${result.stderr.slice(-500)}`,
        );
        throw new RemoveFaceImageError(
          "PROCESS_FAILED",
          "remove-faces process failed",
        );
      }
      return this.parseResponse(result.stdout, requestId);
    } finally {
      release();
    }
  }

  private parseResponse(
    stdout: Buffer,
    requestId: string,
  ): RemoveFaceImageResult {
    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout.toString("utf8"));
    } catch {
      throw new RemoveFaceImageError(
        "INVALID_RESPONSE",
        "remove-faces response is not valid JSON",
      );
    }
    if (!isRecord(parsed)) {
      throw new RemoveFaceImageError(
        "INVALID_RESPONSE",
        "remove-faces response is not an object",
      );
    }
    if (parsed.protocolVersion !== this.config.protocolVersion) {
      throw new RemoveFaceImageError(
        "PROTOCOL_MISMATCH",
        "remove-faces response protocol version does not match",
      );
    }
    if (parsed.requestId !== requestId) {
      throw new RemoveFaceImageError(
        "INVALID_RESPONSE",
        "remove-faces response requestId does not match",
      );
    }
    if (parsed.ok === false) {
      const error = isRecord(parsed.error) ? parsed.error : {};
      const code = typeof error.code === "string" ? error.code : "INTERNAL_ERROR";
      const message =
        typeof error.message === "string"
          ? error.message
          : "remove-faces processing failed";
      throw new RemoveFaceImageError(mapSwiftErrorCode(code), message);
    }
    if (parsed.ok !== true) {
      throw new RemoveFaceImageError(
        "INVALID_RESPONSE",
        "remove-faces response is missing ok",
      );
    }

    const image = isRecord(parsed.image) ? parsed.image : null;
    if (
      !image ||
      image.mimeType !== "image/jpeg" ||
      typeof image.base64 !== "string" ||
      !image.base64 ||
      !isNonNegativeInteger(image.width) ||
      image.width <= 0 ||
      !isNonNegativeInteger(image.height) ||
      image.height <= 0 ||
      !isNonNegativeInteger(parsed.facesDetected) ||
      !isFiniteNumber(parsed.processingMs) ||
      parsed.processingMs < 0
    ) {
      throw new RemoveFaceImageError(
        "INVALID_RESPONSE",
        "remove-faces response has invalid fields",
      );
    }
    if (Buffer.byteLength(image.base64, "utf8") > this.config.maxResponseBytes) {
      throw new RemoveFaceImageError(
        "RESPONSE_TOO_LARGE",
        "remove-faces response image exceeds the size limit",
      );
    }

    const warnings = Array.isArray(parsed.warnings)
      ? parsed.warnings.filter((warning): warning is string => typeof warning === "string")
      : [];

    return {
      requestId,
      base64: image.base64,
      mimeType: "image/jpeg",
      width: image.width,
      height: image.height,
      facesDetected: parsed.facesDetected,
      processingMs: parsed.processingMs,
      warnings,
    };
  }
}
