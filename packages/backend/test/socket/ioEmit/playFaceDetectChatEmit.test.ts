import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ioState } from "../../../src/state/states/ioState";
import { playFaceDetectChatEmit } from "../../../src/socket/ioEmit";

type EmitRecord = { id?: string; event: string; data: unknown };

describe("playFaceDetectChatEmit", () => {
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

  it("target 指定時は対象クライアントだけへ再生指示を送る", () => {
    playFaceDetectChatEmit("client-a");
    expect(emits).toEqual([
      {
        id: "client-a",
        event: "playFaceDetectChatFromServer",
        data: undefined,
      },
    ]);
  });

  it("target 省略時は全クライアントへ送る", () => {
    playFaceDetectChatEmit();
    expect(emits).toEqual([
      { event: "playFaceDetectChatFromServer", data: undefined },
    ]);
  });
});
