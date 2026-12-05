// 表情判定と複数顔からの主顔選択。face-api.js に依存しない純関数として
// 切り出し、しきい値の調整とテストをしやすくする。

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

// 非 neutral を採用する最低確率。false happy で通話が始まる等の影響が
// 大きいため、neutral より厳しめにする。実機のカメラで調整可能。
export const NON_NEUTRAL_MIN_PROBABILITY = 0.55;
// 1位と2位の確率差。拮抗している場合は neutral に倒す。
export const NON_NEUTRAL_MIN_MARGIN = 0.1;

export type ExpressionProbability = {
  expression: string;
  probability: number;
};

/**
 * face-api.js の asSortedArray() の結果から、サーバーへ送る表情を選ぶ。
 * 確信度が低い非 neutral は neutral に丸める。
 */
export const selectExpression = (
  sorted: ExpressionProbability[],
): FaceExpression => {
  const top = sorted[0];
  if (!top) return "neutral";
  if (top.expression === "neutral") return "neutral";
  if (!Number.isFinite(top.probability)) return "neutral";
  if (top.probability < NON_NEUTRAL_MIN_PROBABILITY) return "neutral";

  const second = sorted[1];
  if (
    second &&
    top.probability - second.probability < NON_NEUTRAL_MIN_MARGIN
  ) {
    return "neutral";
  }

  // face-api.js の7クラス以外は neutral に倒す。
  if (!(FACE_EXPRESSIONS as readonly string[]).includes(top.expression)) {
    return "neutral";
  }
  return top.expression as FaceExpression;
};

type FaceCandidate = {
  detection: {
    box: { width: number; height: number };
    score: number;
  };
};

/**
 * 複数顔のうち、面積が最大の顔を主顔として選ぶ。
 * 面積が同じ場合は検出スコアが高い方を選ぶ。
 */
export const pickPrimaryFace = <T extends FaceCandidate>(
  faces: T[],
): T | undefined => {
  let primary: T | undefined;
  let maxArea = -1;

  for (const face of faces) {
    const area = face.detection.box.width * face.detection.box.height;
    if (
      primary === undefined ||
      area > maxArea ||
      (area === maxArea &&
        face.detection.score > primary.detection.score)
    ) {
      primary = face;
      maxArea = area;
    }
  }

  return primary;
};
