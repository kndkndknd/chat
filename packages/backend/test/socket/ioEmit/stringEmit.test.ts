import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ioState } from "../../../src/state/states/ioState";
import { stringEmit } from "../../../src/socket/ioEmit";

type EmitRecord = { id: string; event: string; data: unknown };

describe("stringEmit", () => {
  let emits: EmitRecord[];
  let broadcasts: Array<{ event: string; data: unknown }>;

  beforeEach(() => {
    emits = [];
    broadcasts = [];
    ioState.io = {
      emit: (event: string, data?: unknown) => {
        broadcasts.push({ event, data });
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

  it("既定では align を付けず従来どおり送信する", () => {
    stringEmit("HELLO");

    expect(broadcasts).toEqual([
      {
        event: "stringsFromServer",
        data: { strings: "HELLO", timeout: true },
      },
    ]);
  });

  it("align=left 指定時は宛先へ align を含めて送信する", () => {
    stringEmit("STATUS", false, "client-a", { align: "left" });

    expect(emits).toEqual([
      {
        id: "client-a",
        event: "stringsFromServer",
        data: { strings: "STATUS", timeout: false, align: "left" },
      },
    ]);
  });
});
