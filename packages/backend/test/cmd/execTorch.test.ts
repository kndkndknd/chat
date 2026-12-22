import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stringEmit: vi.fn(),
  torchCmdEmit: vi.fn(),
}));

vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: mocks.stringEmit,
  torchCmdEmit: mocks.torchCmdEmit,
}));

import { execTorch, stopAllTorches } from "../../src/cmd/execTorch";
import { bpmState, clientState } from "../../src/state";

const addClient = (
  id: string,
  torchSupported: boolean,
  bpm = 60,
): void => {
  clientState.client[id] = {
    torchSupported,
  } as any;
  bpmState[id] = {
    bpm,
    METRONOME: { beat: 4, flag: false },
    MODULATION: { beat: 4, flag: false },
    TORCH: { flag: false, type: "STEADY", beat: 4 },
    stream: {},
  };
};

describe("execTorch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.client = {};
    for (const id of Object.keys(bpmState)) delete bpmState[id];
  });

  it("無指定なら torch 対応端末すべてに STEADY を送る", () => {
    addClient("c1", true, 90);
    addClient("c2", true, 120);
    addClient("c3", false);

    execTorch("steady", undefined, "c1");

    expect(mocks.torchCmdEmit).toHaveBeenCalledTimes(2);
    expect(mocks.torchCmdEmit).toHaveBeenCalledWith(
      { mode: "steady", bpm: 90 },
      "c1",
    );
    expect(mocks.torchCmdEmit).toHaveBeenCalledWith(
      { mode: "steady", bpm: 120 },
      "c2",
    );
    expect(bpmState.c1.TORCH).toMatchObject({
      flag: true,
      type: "STEADY",
    });
    expect(bpmState.c2.TORCH.flag).toBe(true);
    expect(bpmState.c3.TORCH.flag).toBe(false);
  });

  it("同じモードを再実行すると OFF になる", () => {
    addClient("c1", true);

    execTorch("steady", ["c1"], "c1");
    expect(bpmState.c1.TORCH.flag).toBe(true);

    execTorch("steady", ["c1"], "c1");
    expect(bpmState.c1.TORCH.flag).toBe(false);
    expect(mocks.torchCmdEmit).toHaveBeenLastCalledWith(
      { mode: "off", bpm: 60 },
      "c1",
    );
  });

  it("別モードのコマンドで切り替える", () => {
    addClient("c1", true);

    execTorch("steady", ["c1"], "c1");
    execTorch("blink", ["c1"], "c1");

    expect(bpmState.c1.TORCH).toMatchObject({
      flag: true,
      type: "BLINK",
    });
    expect(mocks.torchCmdEmit).toHaveBeenLastCalledWith(
      { mode: "blink", bpm: 60 },
      "c1",
    );

    execTorch("steady", ["c1"], "c1");
    expect(bpmState.c1.TORCH).toMatchObject({
      flag: true,
      type: "STEADY",
    });
    expect(mocks.torchCmdEmit).toHaveBeenLastCalledWith(
      { mode: "steady", bpm: 60 },
      "c1",
    );
  });

  it("対応端末が1台も無い無指定コマンドは入力元へメッセージを返す", () => {
    addClient("c1", false);
    addClient("src", true);

    // src 自身が対応端末だと対象になるため、非対応の入力元を別に用意する
    clientState.client.src.torchSupported = false;

    execTorch("blink", undefined, "src");

    expect(mocks.torchCmdEmit).not.toHaveBeenCalled();
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "torch not supported",
      true,
      "src",
    );
  });

  it("個別指定で非対応端末は対象外にし、入力元へメッセージを返す", () => {
    addClient("c1", true);
    addClient("c2", false);
    addClient("src", false);

    execTorch("blink", ["c1", "c2"], "src");

    expect(mocks.torchCmdEmit).toHaveBeenCalledTimes(1);
    expect(mocks.torchCmdEmit).toHaveBeenCalledWith(
      { mode: "blink", bpm: 60 },
      "c1",
    );
    expect(bpmState.c2.TORCH.flag).toBe(false);
    expect(mocks.stringEmit).toHaveBeenCalledWith(
      "torch not supported",
      true,
      "src",
    );
  });

  it("重複した対象は1回だけ処理する", () => {
    addClient("c1", true);

    execTorch("steady", ["c1", "c1"], "c1");

    expect(mocks.torchCmdEmit).toHaveBeenCalledTimes(1);
    expect(bpmState.c1.TORCH.flag).toBe(true);
  });
});

describe("stopAllTorches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.client = {};
    for (const id of Object.keys(bpmState)) delete bpmState[id];
  });

  it("全端末の状態を OFF にし、対応端末へ消灯を送る", () => {
    addClient("c1", true, 80);
    addClient("c2", false);
    bpmState.c1.TORCH.flag = true;
    bpmState.c1.TORCH.type = "BLINK";
    bpmState.c2.TORCH.flag = true;
    bpmState.c2.TORCH.type = "STEADY";

    stopAllTorches();

    expect(bpmState.c1.TORCH.flag).toBe(false);
    expect(bpmState.c2.TORCH.flag).toBe(false);
    expect(mocks.torchCmdEmit).toHaveBeenCalledWith(
      { mode: "off", bpm: 80 },
      "c1",
    );
    expect(mocks.torchCmdEmit).toHaveBeenCalledWith(
      { mode: "off", bpm: 60 },
      "c2",
    );
  });

  it("非対応かつ消灯済みの端末には送らない", () => {
    addClient("c1", true);
    addClient("c2", false);

    stopAllTorches();

    expect(mocks.torchCmdEmit).toHaveBeenCalledTimes(1);
    expect(mocks.torchCmdEmit).toHaveBeenCalledWith(
      { mode: "off", bpm: 60 },
      "c1",
    );
  });
});
