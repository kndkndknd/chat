import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  clientState: {
    client: {} as Record<string, { videoChatTarget?: boolean }>,
  },
  stringEmit: vi.fn(),
  notTargetEmit: vi.fn(),
  parseFlag: vi.fn(),
  parseLengthRange: vi.fn(),
  setLengthRange: vi.fn(),
  setTarget: vi.fn(),
  setRoleIndices: vi.fn(),
  clearRoleIndices: vi.fn(),
  resume: vi.fn(),
}));

vi.mock("../../src/state", () => ({ clientState: mocks.clientState }));
vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: mocks.stringEmit,
}));
vi.mock("../../src/cmd/notTargetEmit", () => ({
  notTargetEmit: mocks.notTargetEmit,
}));
vi.mock("../../src/media/videoChat", () => ({
  parseVideoChatTargetFlag: mocks.parseFlag,
  parseVideoChatLengthRange: mocks.parseLengthRange,
  setVideoChatLengthRange: mocks.setLengthRange,
  setVideoChatTarget: mocks.setTarget,
  setVideoChatRoleIndices: mocks.setRoleIndices,
  clearVideoChatRoleIndices: mocks.clearRoleIndices,
  requestResumeVideoChatIfPending: mocks.resume,
}));

import { videoChatTargetCommand } from "../../src/cmd/videoChatTarget";

describe("videoChatTargetCommand", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clientState.client = {
      c1: { videoChatTarget: true },
      c2: { videoChatTarget: true },
      c3: { videoChatTarget: true },
    };
    mocks.parseFlag.mockImplementation((value?: string) =>
      value === "TRUE" ? true : value === "FALSE" ? false : undefined,
    );
    mocks.parseLengthRange.mockReturnValue(undefined);
    mocks.setTarget.mockImplementation((id: string, enabled: boolean) => {
      const client = mocks.clientState.client[id];
      if (!client) return false;
      client.videoChatTarget = enabled;
      return true;
    });
  });

  test("VIDEOCHAT FALSE は入力端末を対象から外し、他端末の文字列を消す", () => {
    videoChatTargetCommand(["FALSE"], undefined, "c1");

    expect(mocks.setTarget).toHaveBeenCalledWith("c1", false);
    expect(mocks.clientState.client.c1.videoChatTarget).toBe(false);
    expect(mocks.clientState.client.c2.videoChatTarget).toBe(true);
    expect(mocks.notTargetEmit).toHaveBeenCalledWith("c1", ["c1", "c2", "c3"]);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT TARGET FALSE",
      true,
      "c1",
    );
    expect(mocks.resume).not.toHaveBeenCalled();
  });

  test("VIDEOCHAT TRUE は入力端末を対象へ戻し、保留中の中継を再開する", () => {
    mocks.clientState.client.c1.videoChatTarget = false;

    videoChatTargetCommand(["TRUE"], undefined, "c1");

    expect(mocks.setTarget).toHaveBeenCalledWith("c1", true);
    expect(mocks.clientState.client.c1.videoChatTarget).toBe(true);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT TARGET TRUE",
      true,
      "c1",
    );
    expect(mocks.resume).toHaveBeenCalledTimes(1);
  });

  test("番号指定時は入力端末ではなく指定端末の対象を操作する", () => {
    videoChatTargetCommand(["FALSE"], ["c1"], "c3");

    expect(mocks.setTarget).toHaveBeenCalledTimes(1);
    expect(mocks.setTarget).toHaveBeenCalledWith("c1", false);
    expect(mocks.clientState.client.c1.videoChatTarget).toBe(false);
    expect(mocks.clientState.client.c3.videoChatTarget).toBe(true);
    expect(mocks.notTargetEmit).toHaveBeenCalledWith("c3", ["c1", "c2", "c3"]);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT TARGET FALSE",
      true,
      "c3",
    );
    expect(mocks.resume).not.toHaveBeenCalled();
  });

  test("複数端末を指定してまとめて対象へ戻せる", () => {
    mocks.clientState.client.c1.videoChatTarget = false;
    mocks.clientState.client.c2.videoChatTarget = false;

    videoChatTargetCommand(["TRUE"], ["c1", "c2"], "c3");

    expect(mocks.clientState.client.c1.videoChatTarget).toBe(true);
    expect(mocks.clientState.client.c2.videoChatTarget).toBe(true);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT TARGET TRUE",
      true,
      "c3",
    );
    expect(mocks.resume).toHaveBeenCalledTimes(1);
  });

  test("番号指定に存在しない端末が含まれても有効な端末だけ操作する", () => {
    videoChatTargetCommand(
      ["FALSE"],
      [undefined, "c1", "missing"],
      "c3",
    );

    expect(mocks.setTarget).toHaveBeenCalledTimes(2);
    expect(mocks.clientState.client.c1.videoChatTarget).toBe(false);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT TARGET FALSE",
      true,
      "c3",
    );
  });

  test("番号指定した端末がすべて存在しない場合はエラーを返す", () => {
    videoChatTargetCommand(["FALSE"], [undefined, "missing"], "c3");

    expect(mocks.notTargetEmit).not.toHaveBeenCalled();
    expect(mocks.resume).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT: client is not registered",
      true,
      "c3",
    );
  });

  test("VIDEOCHAT IN 0,1,3 は入力端末 index を設定する", () => {
    videoChatTargetCommand(["IN", "0,1,3"], undefined, "c1");

    expect(mocks.setRoleIndices).toHaveBeenCalledWith("in", [0, 1, 3]);
    expect(mocks.notTargetEmit).toHaveBeenCalledWith("c1", ["c1", "c2", "c3"]);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT IN: 0,1,3",
      true,
      "c1",
    );
    expect(mocks.resume).toHaveBeenCalledTimes(1);
  });

  test("VIDEOCHAT OUT 0,2,4 は出力端末 index を設定する", () => {
    videoChatTargetCommand(["OUT", "0,2,4"], undefined, "c1");

    expect(mocks.setRoleIndices).toHaveBeenCalledWith("out", [0, 2, 4]);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT OUT: 0,2,4",
      true,
      "c1",
    );
  });

  test("VIDEOCHAT IN ALL / VIDEOCHAT OUT ALL は各設定を解除する", () => {
    videoChatTargetCommand(["IN", "ALL"], undefined, "c1");
    videoChatTargetCommand(["OUT", "ALL"], undefined, "c1");

    expect(mocks.clearRoleIndices).toHaveBeenNthCalledWith(1, "in");
    expect(mocks.clearRoleIndices).toHaveBeenNthCalledWith(2, "out");
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT IN: ALL",
      true,
      "c1",
    );
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT OUT: ALL",
      true,
      "c1",
    );
  });

  test("VIDEOCHAT ALL は IN/OUT の両方を解除する", () => {
    videoChatTargetCommand(["ALL"], undefined, "c1");

    expect(mocks.clearRoleIndices).toHaveBeenCalledWith();
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT: ALL",
      true,
      "c1",
    );
  });

  test("VIDEOCHAT IN の不正な index はエラーにして設定しない", () => {
    videoChatTargetCommand(["IN", "0,x"], undefined, "c1");

    expect(mocks.setRoleIndices).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT IN: invalid index list",
      true,
      "c1",
    );
  });

  test("VIDEOCHAT <min>-<max> は録画長の範囲を設定して表示する", () => {
    mocks.parseLengthRange.mockReturnValue({
      ok: true,
      minMs: 500,
      maxMs: 2500,
    });

    videoChatTargetCommand(["0.5-2.5"], undefined, "c1");

    expect(mocks.setLengthRange).toHaveBeenCalledWith(500, 2500);
    expect(mocks.notTargetEmit).toHaveBeenCalledWith("c1", ["c1", "c2", "c3"]);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT LENGTH: 0.5-2.5s",
      true,
      "c1",
    );
    expect(mocks.setTarget).not.toHaveBeenCalled();
    expect(mocks.resume).not.toHaveBeenCalled();
  });

  test("VIDEOCHAT の範囲指定で min>max はエラーを表示して状態を変えない", () => {
    mocks.parseLengthRange.mockReturnValue({ ok: false, reason: "min>max" });

    videoChatTargetCommand(["2-0.5"], undefined, "c1");

    expect(mocks.setLengthRange).not.toHaveBeenCalled();
    expect(mocks.notTargetEmit).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT: min > max",
      true,
      "c1",
    );
  });

  test("VIDEOCHAT の範囲指定が不正ならエラーを表示する", () => {
    mocks.parseLengthRange.mockReturnValue({ ok: false, reason: "invalid" });

    videoChatTargetCommand(["0.5-abc"], undefined, "c1");

    expect(mocks.setLengthRange).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT: invalid argument 0.5-abc",
      true,
      "c1",
    );
  });

  test("番号指定の VIDEOCHAT 範囲指定は受け付けない", () => {
    mocks.parseLengthRange.mockReturnValue({
      ok: true,
      minMs: 500,
      maxMs: 2500,
    });

    videoChatTargetCommand(["0.5-2.5"], ["c1"], "c3");

    expect(mocks.setLengthRange).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT: invalid argument 0.5-2.5",
      true,
      "c3",
    );
  });

  test("不正な引数はエラーを表示して状態を変えない", () => {
    videoChatTargetCommand(["MAYBE"], undefined, "c1");

    expect(mocks.setTarget).not.toHaveBeenCalled();
    expect(mocks.notTargetEmit).not.toHaveBeenCalled();
    expect(mocks.resume).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT: invalid argument MAYBE",
      true,
      "c1",
    );
  });

  test("未登録の入力端末にはエラーを返す", () => {
    videoChatTargetCommand(["TRUE"], undefined, "missing");

    expect(mocks.setTarget).toHaveBeenCalledWith("missing", true);
    expect(mocks.notTargetEmit).not.toHaveBeenCalled();
    expect(mocks.resume).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "VIDEOCHAT: client is not registered",
      true,
      "missing",
    );
  });

  test("入力端末が未指定なら何もしない", () => {
    videoChatTargetCommand(["TRUE"], undefined, undefined);

    expect(mocks.setTarget).not.toHaveBeenCalled();
    expect(mocks.stringEmit).not.toHaveBeenCalled();
    expect(mocks.resume).not.toHaveBeenCalled();
  });
});
