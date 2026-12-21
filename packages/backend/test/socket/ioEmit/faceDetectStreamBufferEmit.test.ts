import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ioState } from "../../../src/state/states/ioState";
import { faceDetectStreamBufferEmit } from "../../../src/socket/ioEmit";

type EmitRecord = { id?: string; event: string; data: unknown };

describe("faceDetectStreamBufferEmit", () => {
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

  it("全クライアントへ faceDetectStreamBufferFromServer を送る", () => {
    const buff = { source: "PLAYBACK", audio: new ArrayBuffer(4) };
    faceDetectStreamBufferEmit(buff);

    expect(emits).toEqual([
      { event: "faceDetectStreamBufferFromServer", data: buff },
    ]);
  });
});
