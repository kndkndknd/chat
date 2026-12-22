import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../src/state", () => ({
  streamState: {
    target: { PLAYBACK: [] as string[] },
  },
}));

import { streamState } from "../../src/state";
import {
  clearPlaybackFilter,
  setPlaybackFilter,
} from "../../src/stream/playbackFilter";
import { resolvePlaybackRequest } from "../../src/stream/resolvePlaybackRequest";
import { setProjectMode } from "../../src/project/projectMode";

describe("resolvePlaybackRequest", () => {
  beforeEach(() => {
    clearPlaybackFilter();
    setProjectMode(false);
    streamState.target.PLAYBACK = [];
  });

  test("絞り込み無しは要求の index を recordIndex として通す", () => {
    expect(resolvePlaybackRequest("c1", 3)).toEqual({ recordIndex: 3 });
    expect(resolvePlaybackRequest("c1")).toEqual({ recordIndex: undefined });
  });

  test("recordIndex フィルタは target 内の端末に同じ index を返す", () => {
    streamState.target.PLAYBACK = ["c1"];
    setPlaybackFilter({ kind: "recordIndex", index: 5 });

    expect(resolvePlaybackRequest("c1")).toEqual({ recordIndex: 5 });
    expect(resolvePlaybackRequest("c1", 5)).toEqual({ recordIndex: 5 });
  });

  test("recordIndex フィルタで index が食い違う要求は無視する", () => {
    streamState.target.PLAYBACK = ["c1"];
    setPlaybackFilter({ kind: "recordIndex", index: 5 });

    expect(resolvePlaybackRequest("c1", 4)).toBeNull();
  });

  test("target 外の端末からの要求は無視する", () => {
    streamState.target.PLAYBACK = ["c1"];
    setPlaybackFilter({ kind: "recorderIndex", index: 2 });

    expect(resolvePlaybackRequest("c2")).toBeNull();
  });

  test("target が空なら切断後のフォールバックを許す", () => {
    streamState.target.PLAYBACK = [];
    setPlaybackFilter({ kind: "recordIndex", index: 5 });

    expect(resolvePlaybackRequest("c2")).toEqual({ recordIndex: 5 });
  });

  test("recorderIndex フィルタは明示 index を無視して端末条件を返す", () => {
    streamState.target.PLAYBACK = ["c1"];
    setPlaybackFilter({ kind: "recorderIndex", index: 2 });

    expect(resolvePlaybackRequest("c1", 99)).toEqual({ recorderIndex: 2 });
    expect(resolvePlaybackRequest("c1")).toEqual({ recorderIndex: 2 });
  });

  test("プロジェクトモード中は target 外の端末からの継続要求を弾かない", () => {
    setProjectMode(true);
    streamState.target.PLAYBACK = ["c1"];
    setPlaybackFilter({ kind: "recorderIndex", index: 2 });

    expect(resolvePlaybackRequest("c2")).toEqual({ recorderIndex: 2 });
  });
});
