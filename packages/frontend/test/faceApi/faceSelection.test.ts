import { describe, expect, test } from "vitest";
import {
  pickPrimaryFace,
  selectExpression,
} from "../../src/faceApi/faceSelection";

const expr = (expression: string, probability: number) => ({
  expression,
  probability,
});

describe("selectExpression", () => {
  test("neutral が最大なら neutral", () => {
    expect(
      selectExpression([expr("neutral", 0.4), expr("happy", 0.3)]),
    ).toBe("neutral");
  });

  test("非 neutral が十分な確率と差を持てば採用する", () => {
    expect(
      selectExpression([expr("happy", 0.7), expr("neutral", 0.2)]),
    ).toBe("happy");
    expect(
      selectExpression([expr("sad", 0.8), expr("neutral", 0.1)]),
    ).toBe("sad");
  });

  test("非 neutral の確率が55%未満なら neutral に倒す", () => {
    expect(
      selectExpression([expr("happy", 0.54), expr("neutral", 0.3)]),
    ).toBe("neutral");
  });

  test("1位と2位の差が10ポイント未満なら neutral に倒す", () => {
    expect(
      selectExpression([expr("happy", 0.6), expr("surprised", 0.52)]),
    ).toBe("neutral");
  });

  test("差が10ポイント以上なら採用する", () => {
    expect(
      selectExpression([expr("happy", 0.6), expr("surprised", 0.45)]),
    ).toBe("happy");
  });

  test("未知のラベルや空配列は neutral", () => {
    expect(
      selectExpression([expr("excited", 0.9), expr("neutral", 0.05)]),
    ).toBe("neutral");
    expect(selectExpression([])).toBe("neutral");
  });
});

describe("pickPrimaryFace", () => {
  test("面積が最大の顔を選ぶ", () => {
    const faces = [
      { id: "small", detection: { box: { width: 10, height: 10 }, score: 0.99 } },
      { id: "large", detection: { box: { width: 40, height: 40 }, score: 0.6 } },
      { id: "medium", detection: { box: { width: 20, height: 20 }, score: 0.9 } },
    ];

    expect(pickPrimaryFace(faces)?.id).toBe("large");
  });

  test("面積が同じなら検出スコアが高い方を選ぶ", () => {
    const faces = [
      { id: "low", detection: { box: { width: 20, height: 20 }, score: 0.6 } },
      { id: "high", detection: { box: { width: 20, height: 20 }, score: 0.8 } },
    ];

    expect(pickPrimaryFace(faces)?.id).toBe("high");
  });

  test("空配列なら undefined", () => {
    expect(pickPrimaryFace([])).toBeUndefined();
  });
});
