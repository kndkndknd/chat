import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { cmdEmit } = vi.hoisted(() => ({ cmdEmit: vi.fn() }));

vi.mock("../../src/socket/ioEmit", () => ({ cmdEmit }));

import { sinewaveChange } from "../../src/cmd/sinewaveChange";
import { currentState } from "../../src/state/states/currentState";
import { previousState } from "../../src/state/states/previousState";
import { cmdState } from "../../src/state/states/cmdState";
import { clientState } from "../../src/state/states/clientState";
import { setProjectMode } from "../../src/project/projectMode";

describe("sinewaveChange", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setProjectMode(false);
    currentState.sinewave = {};
    previousState.sinewave = {};
    cmdState.PORTAMENT = 0;
    cmdState.GAIN.SINEWAVE = 0.2;
  });

  afterEach(() => {
    setProjectMode(false);
    vi.restoreAllMocks();
  });

  test("TWICE は全対象の周波数を2倍にして前回値を保持する", () => {
    currentState.sinewave = { c1: 440, c2: 220 };

    sinewaveChange("TWICE");

    expect(currentState.sinewave).toEqual({ c1: 880, c2: 440 });
    expect(previousState.sinewave).toEqual({ c1: 440, c2: 220 });
    expect(cmdEmit).toHaveBeenCalledWith(["c1"], {
      cmd: "SINEWAVE",
      value: 880,
      flag: true,
      fade: 0,
      portament: 0,
      gain: 0.2,
    });
    expect(cmdEmit).toHaveBeenCalledWith(["c2"], {
      cmd: "SINEWAVE",
      value: 440,
      flag: true,
      fade: 0,
      portament: 0,
      gain: 0.2,
    });
  });

  test("HALF は全対象の周波数を1/2にして前回値を保持する", () => {
    currentState.sinewave = { c1: 440 };

    sinewaveChange("HALF");

    expect(currentState.sinewave).toEqual({ c1: 220 });
    expect(previousState.sinewave).toEqual({ c1: 440 });
    expect(cmdEmit).toHaveBeenCalledWith(
      ["c1"],
      expect.objectContaining({ value: 220, flag: true }),
    );
  });

  test("id 指定時はその対象だけを変更する", () => {
    currentState.sinewave = { c1: 440, c2: 220 };

    sinewaveChange("TWICE", { id: "c1" });

    expect(currentState.sinewave).toEqual({ c1: 880, c2: 220 });
    expect(previousState.sinewave).toEqual({ c1: 440 });
    expect(cmdEmit).toHaveBeenCalledTimes(1);
    expect(cmdEmit).toHaveBeenCalledWith(["c1"], expect.anything());
  });

  test("TWICE / HALF 以外では状態を変更しない", () => {
    currentState.sinewave = { c1: 440 };

    sinewaveChange("UNKNOWN");

    expect(currentState.sinewave).toEqual({ c1: 440 });
    expect(cmdEmit).not.toHaveBeenCalled();
  });

  describe("プロジェクトモードの閾値またぎ", () => {
    beforeEach(() => {
      setProjectMode(true);
      clientState.client = {
        p1: { projection: true } as any,
        n1: { projection: false } as any,
      };
      clientState.cmdClient = ["p1", "n1"];
      vi.spyOn(Math, "random").mockReturnValue(0);
    });

    test("project の 150Hz を TWICE して 300Hz になる場合は非 project へ移設する", () => {
      currentState.sinewave = { p1: 150 };

      sinewaveChange("TWICE");

      expect(cmdEmit).toHaveBeenCalledWith(["p1"], {
        cmd: "SINEWAVE",
        value: 150,
        flag: false,
        fade: cmdState.FADE.OUT,
        portament: cmdState.PORTAMENT,
        gain: cmdState.GAIN.SINEWAVE,
      });
      expect(cmdEmit).toHaveBeenCalledWith(["n1"], {
        cmd: "SINEWAVE",
        value: 300,
        flag: true,
        fade: 0,
        portament: cmdState.PORTAMENT,
        gain: cmdState.GAIN.SINEWAVE,
      });
      expect(currentState.sinewave).toEqual({ n1: 300 });
    });

    test("非 project の 300Hz を HALF して 150Hz になる場合は project へ移設する", () => {
      currentState.sinewave = { n1: 300 };

      sinewaveChange("HALF");

      expect(currentState.sinewave).toEqual({ p1: 150 });
      expect(cmdEmit).toHaveBeenCalledWith(
        ["n1"],
        expect.objectContaining({ value: 300, flag: false }),
      );
      expect(cmdEmit).toHaveBeenCalledWith(
        ["p1"],
        expect.objectContaining({ value: 150, flag: true }),
      );
    });

    test("閾値をまたがない場合は同じ端末で周波数だけ変更する", () => {
      currentState.sinewave = { p1: 100 };

      // 100 -> 200 はどちらも 220Hz 未満なので project のまま
      sinewaveChange("TWICE");

      expect(currentState.sinewave).toEqual({ p1: 200 });
      expect(cmdEmit).toHaveBeenCalledTimes(1);
      expect(cmdEmit).toHaveBeenCalledWith(
        ["p1"],
        expect.objectContaining({ value: 200, flag: true }),
      );
    });
  });
});
