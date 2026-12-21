import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ioState } from "../../../src/state/states/ioState";
import { playFaceDetectStreamEmit } from "../../../src/socket/ioEmit";

type EmitRecord = { id?: string; event: string; data: unknown };

describe("playFaceDetectStreamEmit", () => {
  let emits: EmitRecord[];

  beforeEach(() => {
    emits = [];
    ioState.io = {
      emit: (event: string, data?: unknown) => {
        emits.push({ event, data });
      },
      to: (id: string) => ({
        emit: (event: string, data?: unknown) => {
          emits.push({ id, event, data });
        },
      }),
    } as any;
  });

  afterEach(() => {
    ioState.io = null;
  });

  it("target 指定時は対象クライアントだけへ source 付きの再生指示を送る", () => {
    playFaceDetectStreamEmit("PLAYBACK", "client-a");
    expect(emits).toEqual([
      {
        id: "client-a",
        event: "playFaceDetectStreamFromServer",
        data: { source: "PLAYBACK" },
      },
    ]);
  });

  it("target 省略時は全クライアントへ source 付きの再生指示を送る", () => {
    playFaceDetectStreamEmit("TIMELAPSE");
    expect(emits).toEqual([
      {
        event: "playFaceDetectStreamFromServer",
        data: { source: "TIMELAPSE" },
      },
    ]);
  });
});
