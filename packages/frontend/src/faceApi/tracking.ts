import type { MaxFaceDetectFaces } from "../../../../types";

export type FaceBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type DetectedFace = {
  box: FaceBox;
  expression: string;
  score: number;
};

export type TrackedFace = {
  trackId: number;
  box: FaceBox;
  firstSeenAt: number;
  lastSeenAt: number;
  confirmed: boolean;
  emitted: boolean;
  expression: string;
  score: number;
};

export type FaceTrackingState = {
  tracks: TrackedFace[];
  nextTrackId: number;
  lastEmittedAt: number;
  lastEmittedExpression: string | null;
};

export type FaceDetectPayloadFace = {
  trackId: number;
  x: number;
  y: number;
  width: number;
  height: number;
  expression: string;
  score: number;
};

export type FaceDetectPayload = {
  faces: FaceDetectPayloadFace[];
  timestamp: number;
  // 旧バックエンド互換用の代表顔
  x: number;
  y: number;
  width: number;
  height: number;
  expression: string;
};

export const FACE_CONFIRM_MS = 200;
export const TRACK_LOST_MS = 500;
export const EMIT_INTERVAL_MS = 1000;
export const MAX_TRACKED_FACES: MaxFaceDetectFaces = 8;
const MATCH_IOU_THRESHOLD = 0.3;
const MATCH_CENTER_RATIO = 0.5;

export const createFaceTrackingState = (): FaceTrackingState => ({
  tracks: [],
  nextTrackId: 1,
  lastEmittedAt: 0,
  lastEmittedExpression: null,
});

const area = (box: FaceBox): number => box.width * box.height;

const center = (box: FaceBox): { x: number; y: number } => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
});

export const iou = (a: FaceBox, b: FaceBox): number => {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  const intersectionWidth = Math.max(0, right - left);
  const intersectionHeight = Math.max(0, bottom - top);
  const intersection = intersectionWidth * intersectionHeight;
  const union = area(a) + area(b) - intersection;
  return union > 0 ? intersection / union : 0;
};

const centerDistance = (a: FaceBox, b: FaceBox): number => {
  const ca = center(a);
  const cb = center(b);
  return Math.hypot(ca.x - cb.x, ca.y - cb.y);
};

const matchTrackIndex = (
  tracks: TrackedFace[],
  used: Set<number>,
  detection: DetectedFace,
): number | null => {
  let bestIndex: number | null = null;
  let bestIou = MATCH_IOU_THRESHOLD;
  for (let i = 0; i < tracks.length; i++) {
    if (used.has(i)) continue;
    const score = iou(tracks[i].box, detection.box);
    if (score >= bestIou) {
      bestIou = score;
      bestIndex = i;
    }
  }
  if (bestIndex !== null) return bestIndex;

  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < tracks.length; i++) {
    if (used.has(i)) continue;
    const distance = centerDistance(tracks[i].box, detection.box);
    const limit =
      Math.max(
        tracks[i].box.width,
        tracks[i].box.height,
        detection.box.width,
        detection.box.height,
      ) * MATCH_CENTER_RATIO;
    if (distance <= limit && distance < bestDistance) {
      bestDistance = distance;
      bestIndex = i;
    }
  }
  return bestIndex;
};

/**
 * 検出結果と前フレームのトラックを対応付け、200ms継続したトラックを確定する。
 * 検出されないトラックは TRACK_LOST_MS 経過後に破棄する。
 */
export const updateFaceTracks = (
  state: FaceTrackingState,
  detections: DetectedFace[],
  now: number,
): FaceTrackingState => {
  const tracks = state.tracks.map((track) => ({ ...track }));
  const used = new Set<number>();
  let nextTrackId = state.nextTrackId;

  const sortedDetections = [...detections].sort(
    (a, b) => area(b.box) - area(a.box) || b.score - a.score,
  );

  for (const detection of sortedDetections) {
    const index = matchTrackIndex(tracks, used, detection);
    if (index !== null) {
      const track = tracks[index];
      track.box = detection.box;
      track.lastSeenAt = now;
      track.expression = detection.expression;
      track.score = detection.score;
      used.add(index);
      continue;
    }

    tracks.push({
      trackId: nextTrackId++,
      box: detection.box,
      firstSeenAt: now,
      lastSeenAt: now,
      confirmed: false,
      emitted: false,
      expression: detection.expression,
      score: detection.score,
    });
    used.add(tracks.length - 1);
  }

  const alive = tracks
    .filter((track) => now - track.lastSeenAt <= TRACK_LOST_MS)
    .map((track) => ({
      ...track,
      confirmed: track.confirmed || now - track.firstSeenAt >= FACE_CONFIRM_MS,
    }));

  const limited = alive
    .sort((a, b) => area(b.box) - area(a.box) || b.score - a.score)
    .slice(0, MAX_TRACKED_FACES);

  return {
    tracks: limited,
    nextTrackId,
    lastEmittedAt: state.lastEmittedAt,
    lastEmittedExpression: state.lastEmittedExpression,
  };
};

const toPayloadFace = (track: TrackedFace): FaceDetectPayloadFace => ({
  trackId: track.trackId,
  x: track.box.x,
  y: track.box.y,
  width: track.box.width,
  height: track.box.height,
  expression: track.expression,
  score: track.score,
});

/**
 * 新しい確定トラックがあるか、代表顔（面積最大）の表情が前回通知時から
 * 変化していれば、現在の確定トラックをまとめて1つの
 * faceDetectFromClient ペイロードにする。EMIT_INTERVAL_MS 内は送らない。
 */
export const takeFaceDetectPayload = (
  state: FaceTrackingState,
  now: number,
): { state: FaceTrackingState; payload: FaceDetectPayload | null } => {
  if (now - state.lastEmittedAt < EMIT_INTERVAL_MS) {
    return { state, payload: null };
  }

  const confirmed = state.tracks.filter((track) => track.confirmed);
  if (confirmed.length === 0) {
    return { state, payload: null };
  }

  const sortedConfirmed = [...confirmed].sort(
    (a, b) => area(b.box) - area(a.box) || b.score - a.score,
  );
  const representative = sortedConfirmed[0];
  const hasNewFace = confirmed.some((track) => !track.emitted);
  const expressionChanged =
    representative.expression !== state.lastEmittedExpression;
  if (!hasNewFace && !expressionChanged) {
    return { state, payload: null };
  }

  const faces = sortedConfirmed
    .slice(0, MAX_TRACKED_FACES)
    .map(toPayloadFace);
  const primary = faces[0];
  const tracks = state.tracks.map((track) =>
    track.confirmed ? { ...track, emitted: true } : track,
  );

  return {
    state: {
      ...state,
      tracks,
      lastEmittedAt: now,
      lastEmittedExpression: primary.expression,
    },
    payload: {
      faces,
      timestamp: now,
      x: primary.x,
      y: primary.y,
      width: primary.width,
      height: primary.height,
      expression: primary.expression,
    },
  };
};
