import { afterEach, describe, expect, test } from "vitest";
import {
  filterClientIdsBySide,
  isClientOnSide,
  isProjectClient,
  routingSideForBass,
  routingSideForSampleRate,
  routingSideForSineFrequency,
  setProjectMode,
  sineSideForFrequency,
  streamSideForSampleRate,
} from "../../src/project/projectMode";

const clients = {
  p1: { projection: true },
  p2: { projection: true },
  n1: { projection: false },
  n2: {},
};

describe("projectMode helpers", () => {
  afterEach(() => {
    setProjectMode(false);
  });

  test("サイン波の境界は 220Hz 未満が project", () => {
    expect(sineSideForFrequency(219.999)).toBe("project");
    expect(sineSideForFrequency(220)).toBe("normal");
    expect(sineSideForFrequency(440)).toBe("normal");
  });

  test("ストリームの境界は 13230Hz (0.3倍速) 未満が project", () => {
    expect(streamSideForSampleRate(13229.999)).toBe("project");
    expect(streamSideForSampleRate(13230)).toBe("normal");
    expect(streamSideForSampleRate(22050)).toBe("normal");
    expect(streamSideForSampleRate(44100)).toBe("normal");
  });

  test("projection flag で project 端末を判定する", () => {
    expect(isProjectClient(clients.p1)).toBe(true);
    expect(isProjectClient(clients.n1)).toBe(false);
    expect(isProjectClient(undefined)).toBe(false);
  });

  test("側フィルタは存在しない ID を除外する", () => {
    expect(filterClientIdsBySide(["p1", "n1", "p2", "missing"], "project", clients)).toEqual([
      "p1",
      "p2",
    ]);
    expect(filterClientIdsBySide(["p1", "n1", "n2", "missing"], "normal", clients)).toEqual([
      "n1",
      "n2",
    ]);
    expect(isClientOnSide("missing", "normal", clients)).toBe(false);
  });

  test("モード OFF のときは side 制約を返さない", () => {
    expect(routingSideForSineFrequency(100)).toBeUndefined();
    expect(routingSideForSampleRate(11025)).toBeUndefined();
    expect(routingSideForBass()).toBeUndefined();
  });

  test("モード ON のときは周波数・サンプルレート・BASS の側を返す", () => {
    setProjectMode(true);
    expect(routingSideForSineFrequency(100)).toBe("project");
    expect(routingSideForSineFrequency(300)).toBe("normal");
    expect(routingSideForSampleRate(11025)).toBe("project");
    expect(routingSideForSampleRate(44100)).toBe("normal");
    expect(routingSideForBass()).toBe("project");
  });
});
