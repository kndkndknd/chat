export type RemoveFaceImageErrorCode =
  | "INVALID_REQUEST"
  | "SNAPSHOT_NOT_FOUND"
  | "SNAPSHOT_INVALID"
  | "SNAPSHOT_TOO_LARGE"
  | "DISABLED"
  | "UNSUPPORTED_PLATFORM"
  | "BINARY_NOT_FOUND"
  | "BINARY_NOT_EXECUTABLE"
  | "PROTOCOL_MISMATCH"
  | "TIMEOUT"
  | "PROCESS_FAILED"
  | "INVALID_RESPONSE"
  | "RESPONSE_TOO_LARGE"
  | "BUSY"
  | "UNSUPPORTED_MIME_TYPE"
  | "INPUT_TOO_LARGE"
  | "IMAGE_TOO_LARGE"
  | "DECODE_FAILED"
  | "ENCODE_FAILED"
  | "INTERNAL_ERROR";

const HTTP_STATUS: Record<RemoveFaceImageErrorCode, number> = {
  INVALID_REQUEST: 400,
  SNAPSHOT_NOT_FOUND: 409,
  SNAPSHOT_INVALID: 422,
  SNAPSHOT_TOO_LARGE: 413,
  DISABLED: 503,
  UNSUPPORTED_PLATFORM: 503,
  BINARY_NOT_FOUND: 503,
  BINARY_NOT_EXECUTABLE: 503,
  PROTOCOL_MISMATCH: 503,
  TIMEOUT: 504,
  PROCESS_FAILED: 500,
  INVALID_RESPONSE: 500,
  RESPONSE_TOO_LARGE: 500,
  BUSY: 503,
  UNSUPPORTED_MIME_TYPE: 422,
  INPUT_TOO_LARGE: 413,
  IMAGE_TOO_LARGE: 413,
  DECODE_FAILED: 422,
  ENCODE_FAILED: 500,
  INTERNAL_ERROR: 500,
};

export const httpStatusForCode = (code: RemoveFaceImageErrorCode): number =>
  HTTP_STATUS[code] ?? 500;

export class RemoveFaceImageError extends Error {
  readonly code: RemoveFaceImageErrorCode;
  readonly httpStatus: number;

  constructor(code: RemoveFaceImageErrorCode, message: string) {
    super(message);
    this.name = "RemoveFaceImageError";
    this.code = code;
    this.httpStatus = httpStatusForCode(code);
  }
}
