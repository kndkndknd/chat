import { beforeEach, describe, expect, test } from "vitest";
import {
  currentState,
  faceDetectRandomRateState,
  previousState,
  sampleRateState,
} from "../../src/state";
import { resetRuntimeStreamState } from "../../src/state/startupState";

describe("resetRuntimeStreamState", () => {
  beforeEach(() => {
    currentState.stream = {
      CHAT: true,
      PLAYBACK: true,
      TIMELAPSE: false,
      UPLOAD: true,
    };
    currentState.RECORD = true;
    currentState.WHOLE = true;
    previousState.stream = {
      CHAT: true,
      PLAYBACK: true,
      TIMELAPSE: false,
      UPLOAD: true,
    };
    previousState.RECORD = true;
    sampleRateState.randomrate.CHAT = false;
    sampleRateState.randomrate.PLAYBACK = false;
    faceDetectRandomRateState.CHAT = false;
    faceDetectRandomRateState.PLAYBACK = false;
  });

  test("currentState の再生フラグと RECORD / WHOLE を初期化する", () => {
    resetRuntimeStreamState();

    expect(currentState.stream).toEqual({
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      UPLOAD: false,
    });
    expect(currentState.RECORD).toBe(false);
    expect(currentState.WHOLE).toBe(false);
  });

  test("previousState の再生フラグと RECORD も初期化する", () => {
    resetRuntimeStreamState();

    expect(previousState.stream).toEqual({
      CHAT: false,
      PLAYBACK: false,
      TIMELAPSE: false,
      UPLOAD: false,
    });
    expect(previousState.RECORD).toBe(false);
  });

  test("顔認識シナリオ由来の CHAT / PLAYBACK randomrate が残っていたら解除する", () => {
    faceDetectRandomRateState.CHAT = true;
    faceDetectRandomRateState.PLAYBACK = true;
    sampleRateState.randomrate.CHAT = true;
    sampleRateState.randomrate.PLAYBACK = true;

    resetRuntimeStreamState();

    expect(sampleRateState.randomrate.CHAT).toBe(false);
    expect(sampleRateState.randomrate.PLAYBACK).toBe(false);
    expect(faceDetectRandomRateState.CHAT).toBe(false);
    expect(faceDetectRandomRateState.PLAYBACK).toBe(false);
  });

  test("操作者が有効化した CHAT / PLAYBACK randomrate は維持する", () => {
    faceDetectRandomRateState.CHAT = false;
    faceDetectRandomRateState.PLAYBACK = false;
    sampleRateState.randomrate.CHAT = true;
    sampleRateState.randomrate.PLAYBACK = true;

    resetRuntimeStreamState();

    expect(sampleRateState.randomrate.CHAT).toBe(true);
    expect(sampleRateState.randomrate.PLAYBACK).toBe(true);
    expect(faceDetectRandomRateState.CHAT).toBe(false);
    expect(faceDetectRandomRateState.PLAYBACK).toBe(false);
  });

  test("所有権マーカーがあるストリームだけ解除する", () => {
    faceDetectRandomRateState.CHAT = true;
    faceDetectRandomRateState.PLAYBACK = false;
    sampleRateState.randomrate.CHAT = true;
    sampleRateState.randomrate.PLAYBACK = true;

    resetRuntimeStreamState();

    expect(sampleRateState.randomrate.CHAT).toBe(false);
    expect(sampleRateState.randomrate.PLAYBACK).toBe(true);
    expect(faceDetectRandomRateState.CHAT).toBe(false);
    expect(faceDetectRandomRateState.PLAYBACK).toBe(false);
  });
});
