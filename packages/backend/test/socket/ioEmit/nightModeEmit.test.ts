import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ioState } from "../../../src/state/states/ioState";
import { blackModeEmit, masterMuteEmit } from "../../../src/socket/ioEmit";

type EmitRecord = { id?: string; event: string; data: unknown };

describe("nightModeEmit", () => {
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

  it("blackModeEmit は ON/OFF で別イベントを全端末へ送る", () => {
    blackModeEmit(true);
    blackModeEmit(false);

    expect(emits).toEqual([
      { event: "blackFromServer", data: undefined },
      { event: "blackOffFromServer", data: undefined },
    ]);
  });

  it("blackModeEmit は target 指定時に対象端末だけへ送る", () => {
    blackModeEmit(true, "client-a");

    expect(emits).toEqual([
      { id: "client-a", event: "blackFromServer", data: undefined },
    ]);
  });

  it("masterMuteEmit は ON/OFF で別イベントを全端末へ送る", () => {
    masterMuteEmit(true);
    masterMuteEmit(false);

    expect(emits).toEqual([
      { event: "masterMuteFromServer", data: undefined },
      { event: "masterUnmuteFromServer", data: undefined },
    ]);
  });

  it("masterMuteEmit は target 指定時に対象端末だけへ送る", () => {
    masterMuteEmit(true, "client-a");

    expect(emits).toEqual([
      { id: "client-a", event: "masterMuteFromServer", data: undefined },
    ]);
  });
});
