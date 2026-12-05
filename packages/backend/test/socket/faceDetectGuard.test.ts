import { describe, expect, test } from "vitest";
import {
  checkFaceDetectSender,
  FACE_DETECT_MIN_INTERVAL_MS,
} from "../../src/socket/faceDetectGuard";

describe("checkFaceDetectSender", () => {
  test("未登録クライアントは拒否する", () => {
    expect(checkFaceDetectSender(undefined, 10_000, 0)).toBe("unregistered");
  });

  test("facedetection が false のクライアントは拒否する", () => {
    expect(checkFaceDetectSender({ facedetection: false }, 10_000, 0)).toBe(
      "disabled",
    );
  });

  test("前回受理から1秒未満の連投は拒否する", () => {
    expect(
      checkFaceDetectSender(
        { facedetection: true },
        FACE_DETECT_MIN_INTERVAL_MS - 1,
        0,
      ),
    ).toBe("rateLimited");
  });

  test("前回受理から1秒以上なら受理する", () => {
    expect(
      checkFaceDetectSender(
        { facedetection: true },
        FACE_DETECT_MIN_INTERVAL_MS,
        0,
      ),
    ).toBe("ok");
  });

  test("登録済みで facedetection が true なら受理する", () => {
    expect(checkFaceDetectSender({ facedetection: true }, 10_000, 5_000)).toBe(
      "ok",
    );
  });
});
