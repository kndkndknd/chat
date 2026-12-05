// face-api.js の FaceExpressions が返す7クラス。
// クライアントから受け取る expression はこの範囲だけを許可する。
export const FACE_EXPRESSIONS = [
  "neutral",
  "happy",
  "sad",
  "angry",
  "fearful",
  "disgusted",
  "surprised",
] as const;

export type FaceExpression = (typeof FACE_EXPRESSIONS)[number];

export const isFaceExpression = (value: unknown): value is FaceExpression =>
  typeof value === "string" &&
  (FACE_EXPRESSIONS as readonly string[]).includes(value);
