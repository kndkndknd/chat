import { beforeEach, describe, expect, test } from "vitest";
import {
  faceDetectKey,
  getPersistedFacedetection,
  persistFacedetection,
} from "../../src/clientSetting/faceDetectPersistence";
import { clientState } from "../../src/state";

const clearSaved = () => {
  for (const key of Object.keys(clientState.faceDetectCommand)) {
    delete clientState.faceDetectCommand[key];
  }
};

describe("faceDetectPersistence", () => {
  beforeEach(() => clearSaved());

  test("deviceId がある場合は端末ID + URL パスのキーを使う", () => {
    const legacy = faceDetectKey("10.0.0.1", "/face");
    const device = faceDetectKey("10.0.0.1", "/face", "device-a");

    expect(device).not.toBe(legacy);
    expect(JSON.parse(device)).toEqual(["device", "device-a", "/face"]);
  });

  test("同じ IP / URL パスでも端末IDが違えば別の保存値になる", () => {
    clientState.faceDetectCommand[
      faceDetectKey("10.0.0.1", "/face", "device-a")
    ] = true;
    clientState.faceDetectCommand[
      faceDetectKey("10.0.0.1", "/face", "device-b")
    ] = false;

    expect(
      getPersistedFacedetection("10.0.0.1", "/face", true, "device-a"),
    ).toBe(true);
    expect(
      getPersistedFacedetection("10.0.0.1", "/face", true, "device-b"),
    ).toBe(false);
    // 未保存の端末は既定値。
    expect(
      getPersistedFacedetection("10.0.0.1", "/face", true, "device-c"),
    ).toBe(true);
  });

  test("端末IDの保存値が旧 IP + パスキーより優先される", () => {
    clientState.faceDetectCommand[faceDetectKey("10.0.0.1", "/1")] = true;
    clientState.faceDetectCommand[
      faceDetectKey("10.0.0.1", "/1", "device-a")
    ] = false;

    expect(getPersistedFacedetection("10.0.0.1", "/1", true, "device-a")).toBe(
      false,
    );
  });

  test("端末IDの保存値がなければ旧 IP + パスキーを初回だけ参照する", () => {
    clientState.faceDetectCommand[faceDetectKey("10.0.0.1", "/1")] = true;

    expect(
      getPersistedFacedetection("10.0.0.1", "/1", false, "device-a"),
    ).toBe(true);
  });

  test("保存値が boolean でない場合は既定値を使う", () => {
    (clientState.faceDetectCommand as Record<string, unknown>)[
      faceDetectKey("10.0.0.1", "/1", "device-a")
    ] = "true";

    expect(
      getPersistedFacedetection("10.0.0.1", "/1", false, "device-a"),
    ).toBe(false);
  });

  test("persistFacedetection は deviceId 付きのキーへ保存する", () => {
    persistFacedetection({
      ipAddress: "10.0.0.1",
      urlPathName: "/face",
      deviceId: "device-a",
      facedetection: true,
    });

    expect(
      clientState.faceDetectCommand[
        faceDetectKey("10.0.0.1", "/face", "device-a")
      ],
    ).toBe(true);
    expect(
      clientState.faceDetectCommand[faceDetectKey("10.0.0.1", "/face")],
    ).toBeUndefined();
  });

  test("deviceId が無い場合は従来の IP + URL パスキーへ保存する", () => {
    persistFacedetection({
      ipAddress: "10.0.0.1",
      urlPathName: "/1",
      facedetection: false,
    });

    expect(
      clientState.faceDetectCommand[faceDetectKey("10.0.0.1", "/1")],
    ).toBe(false);
  });
});
