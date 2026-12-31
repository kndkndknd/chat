import { streamList } from "../data";
import { GAIN_MAX, GAIN_MIN, isGainKey } from "../cmd/gainValue";
import {
  isVideoChatContainer,
  MAX_VIDEO_CHAT_BYTES,
} from "../redis/videoChatRedis";
import {
  isVideoRecordContainer,
  MAX_VIDEO_RECORD_CHUNK_BYTES,
} from "../redis/videoRecordRedis";
import {
  VIDEO_RECORD_MAX_LENGTH_MS,
  VIDEO_RECORD_MIN_LENGTH_MS,
} from "../media/videoRecordLimits";
import type {
  MaxFaceDetectFaces,
  VideoChatTab5UploadDataType,
  VideoChatUploadDataType,
  VideoPlaybackEndDataType,
  VideoRecordDoneDataType,
  VideoRecordUploadDataType,
} from "../../../../types";

const MAX_SOURCE_LENGTH = 128;
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const MAX_VIDEO_CHARS = 2 * 1024 * 1024;
const MAX_BUFFER_SIZE = 1 << 20;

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
  torchSupported?: boolean;
  sttToken?: string;
  // VIDEOCHAT を MJPEG + PCM でやり取りする Tab5 クライアント。
  clientType?: "tab5";
};

export const isConnectData = (value: unknown): value is ConnectData =>
  isRecord(value) &&
  typeof value.urlPathName === "string" &&
  (value.clientMode === undefined || typeof value.clientMode === "string") &&
  isOptionalNumber(value.width) &&
  isOptionalNumber(value.height) &&
  (value.isMobile === undefined || typeof value.isMobile === "boolean") &&
  (value.torchSupported === undefined ||
    typeof value.torchSupported === "boolean") &&
  (value.sttToken === undefined || typeof value.sttToken === "string") &&
  (value.clientType === undefined || value.clientType === "tab5");

export type SttToggleData = { enabled: boolean };

export const isSttToggleData = (value: unknown): value is SttToggleData =>
  isRecord(value) && typeof value.enabled === "boolean";

export type SttAudioData = {
  audio: ArrayBuffer;
  sampleRate: number;
};

const MAX_SAMPLE_RATE = 192000;

export const isSttAudioData = (value: unknown): value is SttAudioData =>
  isRecord(value) &&
  isArrayBuffer(value.audio) &&
  value.audio.byteLength > 0 &&
  value.audio.byteLength <= MAX_AUDIO_BYTES &&
  value.audio.byteLength % Float32Array.BYTES_PER_ELEMENT === 0 &&
  isFiniteNumber(value.sampleRate) &&
  value.sampleRate > 0 &&
  value.sampleRate <= MAX_SAMPLE_RATE;

export type SttResultData = {
  clientId: string;
  text: string;
  t?: number;
};

const MAX_STT_TEXT_LENGTH = 4096;

export const isSttResultData = (value: unknown): value is SttResultData =>
  isRecord(value) &&
  typeof value.clientId === "string" &&
  value.clientId.length > 0 &&
  value.clientId.length <= MAX_SOURCE_LENGTH &&
  typeof value.text === "string" &&
  value.text.length > 0 &&
  value.text.length <= MAX_STT_TEXT_LENGTH &&
  (value.t === undefined || isFiniteNumber(value.t));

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

export type VideoChatUploadData = VideoChatUploadDataType;

const MAX_VIDEO_CHAT_SESSION_ID_LENGTH = 128;
const MAX_MIME_TYPE_LENGTH = 128;

export const isVideoChatUploadData = (
  value: unknown,
): value is VideoChatUploadData =>
  isRecord(value) &&
  typeof value.sessionId === "string" &&
  value.sessionId.length > 0 &&
  value.sessionId.length <= MAX_VIDEO_CHAT_SESSION_ID_LENGTH &&
  typeof value.container === "string" &&
  isVideoChatContainer(value.container) &&
  typeof value.mimeType === "string" &&
  value.mimeType.length > 0 &&
  value.mimeType.length <= MAX_MIME_TYPE_LENGTH &&
  isArrayBuffer(value.blob) &&
  value.blob.byteLength > 0 &&
  value.blob.byteLength <= MAX_VIDEO_CHAT_BYTES;

// VIDEORECORD: クライアントから送られる録画チャンク。
export type VideoRecordUploadData = VideoRecordUploadDataType;

export const isVideoRecordUploadData = (
  value: unknown,
): value is VideoRecordUploadData =>
  isRecord(value) &&
  typeof value.sessionId === "string" &&
  value.sessionId.length > 0 &&
  value.sessionId.length <= MAX_VIDEO_CHAT_SESSION_ID_LENGTH &&
  Number.isInteger(value.seq) &&
  (value.seq as number) >= 0 &&
  isFiniteNumber(value.durationMs) &&
  value.durationMs >= VIDEO_RECORD_MIN_LENGTH_MS &&
  value.durationMs <= VIDEO_RECORD_MAX_LENGTH_MS &&
  typeof value.container === "string" &&
  isVideoRecordContainer(value.container) &&
  typeof value.mimeType === "string" &&
  value.mimeType.length > 0 &&
  value.mimeType.length <= MAX_MIME_TYPE_LENGTH &&
  isArrayBuffer(value.blob) &&
  value.blob.byteLength > 0 &&
  value.blob.byteLength <= MAX_VIDEO_RECORD_CHUNK_BYTES;

export type VideoRecordDoneData = VideoRecordDoneDataType;

export const isVideoRecordDoneData = (
  value: unknown,
): value is VideoRecordDoneData =>
  isRecord(value) &&
  typeof value.sessionId === "string" &&
  value.sessionId.length > 0 &&
  value.sessionId.length <= MAX_VIDEO_CHAT_SESSION_ID_LENGTH &&
  (value.reason === "completed" || value.reason === "error");

export type VideoPlaybackEndData = VideoPlaybackEndDataType;

export const isVideoPlaybackEndData = (
  value: unknown,
): value is VideoPlaybackEndData =>
  isRecord(value) &&
  typeof value.playbackId === "string" &&
  value.playbackId.length > 0 &&
  value.playbackId.length <= MAX_VIDEO_CHAT_SESSION_ID_LENGTH &&
  typeof value.chunkId === "string" &&
  value.chunkId.length > 0 &&
  value.chunkId.length <= MAX_VIDEO_CHAT_SESSION_ID_LENGTH &&
  (value.reason === "ended" || value.reason === "error");

const MAX_VIDEO_CHAT_TAB5_FPS = 60;
const MAX_VIDEO_CHAT_TAB5_LENGTH_MS = 10000;
const MAX_VIDEO_CHAT_TAB5_AUDIO_BYTES = 4 * 1024 * 1024;

export const isVideoChatTab5UploadData = (
  value: unknown,
): value is VideoChatTab5UploadDataType =>
  isRecord(value) &&
  typeof value.sessionId === "string" &&
  value.sessionId.length > 0 &&
  value.sessionId.length <= MAX_VIDEO_CHAT_SESSION_ID_LENGTH &&
  isFiniteNumber(value.length) &&
  value.length > 0 &&
  value.length <= MAX_VIDEO_CHAT_TAB5_LENGTH_MS &&
  isFiniteNumber(value.fps) &&
  value.fps > 0 &&
  value.fps <= MAX_VIDEO_CHAT_TAB5_FPS &&
  isArrayBuffer(value.frames) &&
  value.frames.byteLength > 0 &&
  value.frames.byteLength <= MAX_VIDEO_CHAT_BYTES &&
  (value.audio === undefined ||
    (isArrayBuffer(value.audio) &&
      value.audio.byteLength > 0 &&
      value.audio.byteLength <= MAX_VIDEO_CHAT_TAB5_AUDIO_BYTES));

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

export type FaceDetectFace = {
  trackId?: number;
  x: number;
  y?: number;
  width: number;
  height: number;
  expression: string;
  score?: number;
};

export type FaceDetectData = {
  faces?: FaceDetectFace[];
  // 旧形式（単一顔）との互換用
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  expression?: string;
};

export type FaceDetectStatusData = { detected: boolean };

export const isFaceDetectStatusData = (
  value: unknown,
): value is FaceDetectStatusData =>
  isRecord(value) && typeof value.detected === "boolean";

export const MAX_FACE_DETECT_FACES: MaxFaceDetectFaces = 8;

const isFaceDetectFace = (value: unknown): value is FaceDetectFace =>
  isRecord(value) &&
  isFiniteNumber(value.x) &&
  (value.y === undefined || isFiniteNumber(value.y)) &&
  isFiniteNumber(value.width) &&
  value.width > 0 &&
  isFiniteNumber(value.height) &&
  value.height > 0 &&
  typeof value.expression === "string" &&
  (value.trackId === undefined ||
    (isFiniteNumber(value.trackId) && Number.isInteger(value.trackId))) &&
  (value.score === undefined || isFiniteNumber(value.score));

export const isFaceDetectData = (value: unknown): value is FaceDetectData => {
  if (!isRecord(value)) return false;

  if (value.faces !== undefined) {
    return (
      Array.isArray(value.faces) &&
      value.faces.length > 0 &&
      value.faces.length <= MAX_FACE_DETECT_FACES &&
      value.faces.every(isFaceDetectFace)
    );
  }

  return (
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.width) &&
    isFiniteNumber(value.height) &&
    typeof value.expression === "string"
  );
};

export type RelayRegisterData = { role: "sender" | "receiver" };

export const isRelayRegisterData = (
  value: unknown,
): value is RelayRegisterData =>
  isRecord(value) &&
  (value.role === "sender" || value.role === "receiver");

export const isSdpDescription = (
  value: unknown,
): value is RTCSessionDescriptionInit =>
  isRecord(value) &&
  typeof value.type === "string" &&
  (value.sdp === undefined || typeof value.sdp === "string");

export const isIceCandidate = (
  value: unknown,
): value is RTCIceCandidateInit =>
  isRecord(value) && typeof value.candidate === "string";
