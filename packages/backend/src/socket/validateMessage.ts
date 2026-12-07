import type {
  webRtcIceCandidateType,
  webRtcSdpType,
} from "../../../../types";
import { streamList } from "../data";
import { GAIN_MAX, GAIN_MIN, isGainKey } from "../cmd/gainValue";
import { isFaceExpression, type FaceExpression } from "../faceExpression";

const MAX_SOURCE_LENGTH = 128;
const MAX_DEVICE_ID_LENGTH = 128;
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const MAX_VIDEO_CHARS = 2 * 1024 * 1024;
const MAX_BUFFER_SIZE = 1 << 20;
const MAX_SIGNALING_ID_CHARS = 128;
const MAX_SDP_CHARS = 64 * 1024;
const MAX_ICE_CANDIDATE_CHARS = 2 * 1024;
const MAX_ICE_FIELD_CHARS = 256;
const MAX_ICE_M_LINE_INDEX = 1024;

export const isRecord = (
  value: unknown,
): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export const isArrayBuffer = (value: unknown): value is ArrayBuffer =>
  value instanceof ArrayBuffer;

export const isAllowedSource = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_SOURCE_LENGTH &&
  (value === "CHAT" || streamList.includes(value));

const isOptionalNumber = (value: unknown): boolean =>
  value === undefined || isFiniteNumber(value);

export type ConnectData = {
  clientMode?: string;
  urlPathName: string;
  width?: number;
  height?: number;
  isMobile?: boolean;
  // FACEDETECT の保存キーに使う端末識別子。未対応クライアントでは未指定。
  deviceId?: string;
};

export const isConnectData = (value: unknown): value is ConnectData =>
  isRecord(value) &&
  typeof value.urlPathName === "string" &&
  (value.clientMode === undefined || typeof value.clientMode === "string") &&
  isOptionalNumber(value.width) &&
  isOptionalNumber(value.height) &&
  (value.isMobile === undefined || typeof value.isMobile === "boolean") &&
  (value.deviceId === undefined ||
    (typeof value.deviceId === "string" &&
      value.deviceId.length > 0 &&
      value.deviceId.length <= MAX_DEVICE_ID_LENGTH));

export type ChatData = {
  source: string;
  audio: ArrayBuffer;
  video: string;
  bufferSize: number;
  from?: string;
};

export const isChatData = (value: unknown): value is ChatData =>
  isRecord(value) &&
  isAllowedSource(value.source) &&
  isArrayBuffer(value.audio) &&
  value.audio.byteLength > 0 &&
  value.audio.byteLength <= MAX_AUDIO_BYTES &&
  typeof value.video === "string" &&
  value.video.length <= MAX_VIDEO_CHARS &&
  isFiniteNumber(value.bufferSize) &&
  value.bufferSize > 0 &&
  value.bufferSize <= MAX_BUFFER_SIZE &&
  (value.from === undefined || typeof value.from === "string");

export type WorkletData = {
  video: string;
  audio: ArrayBuffer;
  source: string;
  bufferSize: number;
  index?: number;
};

export const isWorkletData = (value: unknown): value is WorkletData =>
  isRecord(value) &&
  isAllowedSource(value.source) &&
  isArrayBuffer(value.audio) &&
  value.audio.byteLength > 0 &&
  value.audio.byteLength <= MAX_AUDIO_BYTES &&
  typeof value.video === "string" &&
  value.video.length <= MAX_VIDEO_CHARS &&
  isFiniteNumber(value.bufferSize) &&
  value.bufferSize > 0 &&
  value.bufferSize <= MAX_BUFFER_SIZE &&
  (value.index === undefined || isFiniteNumber(value.index));

export type StreamReqData = { source: string; index?: number };

export const isStreamReqData = (value: unknown): value is StreamReqData =>
  isRecord(value) &&
  isAllowedSource(value.source) &&
  (value.index === undefined || isFiniteNumber(value.index));

export const isResizeData = (
  value: unknown,
): value is { width?: number; height?: number } =>
  isRecord(value) &&
  isOptionalNumber(value.width) &&
  isOptionalNumber(value.height);

export const isGainData = (value: unknown): value is Record<string, number> =>
  isRecord(value) &&
  Object.keys(value).every((key) => isGainKey(key)) &&
  Object.values(value).every(
    (item) =>
      isFiniteNumber(item) &&
      item >= GAIN_MIN &&
      item <= GAIN_MAX,
  );

export const isMediaUploadData = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value.container === "string" &&
  typeof value.mimeType === "string" &&
  isArrayBuffer(value.blob);

export type WholeData = {
  audio: ArrayBuffer;
  video: string;
  source: string;
  bufferSize: number;
};

export const isWholeData = (value: unknown): value is WholeData =>
  isRecord(value) &&
  isArrayBuffer(value.audio) &&
  value.audio.byteLength > 0 &&
  value.audio.byteLength <= MAX_AUDIO_BYTES &&
  typeof value.video === "string" &&
  value.video.length <= MAX_VIDEO_CHARS &&
  isAllowedSource(value.source) &&
  isFiniteNumber(value.bufferSize) &&
  value.bufferSize > 0 &&
  value.bufferSize <= MAX_BUFFER_SIZE;

export type FaceDetectData = {
  detected: boolean;
  x?: number;
  width?: number;
  height?: number;
  expression?: FaceExpression;
};

export const isFaceDetectData = (value: unknown): value is FaceDetectData => {
  if (!isRecord(value) || typeof value.detected !== "boolean") return false;
  // 認識失敗の通知は顔の位置・表情を持たない。
  if (!value.detected) return true;
  return (
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.width) &&
    isFiniteNumber(value.height) &&
    (value.expression === undefined || isFaceExpression(value.expression))
  );
};

// ---- WebRTC 通話シグナリング ----------------------------------------------

export type SdpDescription = webRtcSdpType;

export type SdpKind = "offer" | "answer";

// callId / to は UUID などを想定する。極端に長い文字列を中継しない。
export const isSignalingId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_SIGNALING_ID_CHARS;

// expectedType を渡すと offer / answer の向きも検証する。
// SDP は実データが必ず入るため、空文字は不正として扱う。
export const isSdpDescription = (
  value: unknown,
  expectedType?: SdpKind,
): value is SdpDescription =>
  isRecord(value) &&
  typeof value.type === "string" &&
  (value.type === "offer" || value.type === "answer") &&
  (expectedType === undefined || value.type === expectedType) &&
  typeof value.sdp === "string" &&
  value.sdp.length > 0 &&
  value.sdp.length <= MAX_SDP_CHARS;

export type IceCandidate = webRtcIceCandidateType;

export const isIceCandidate = (value: unknown): value is IceCandidate =>
  isRecord(value) &&
  typeof value.candidate === "string" &&
  value.candidate.length <= MAX_ICE_CANDIDATE_CHARS &&
  (value.sdpMid === undefined ||
    value.sdpMid === null ||
    (typeof value.sdpMid === "string" &&
      value.sdpMid.length <= MAX_ICE_FIELD_CHARS)) &&
  (value.sdpMLineIndex === undefined ||
    value.sdpMLineIndex === null ||
    (typeof value.sdpMLineIndex === "number" &&
      Number.isInteger(value.sdpMLineIndex) &&
      value.sdpMLineIndex >= 0 &&
      value.sdpMLineIndex <= MAX_ICE_M_LINE_INDEX)) &&
  (value.usernameFragment === undefined ||
    value.usernameFragment === null ||
    (typeof value.usernameFragment === "string" &&
      value.usernameFragment.length <= MAX_ICE_FIELD_CHARS));
