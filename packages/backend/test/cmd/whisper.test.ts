import { beforeEach, describe, expect, test, vi } from "vitest";

const { clientState, sttState, stringEmit } = vi.hoisted(() => {
  const enabledClients = new Set<string>();
  return {
    clientState: { client: {} as Record<string, any> },
    sttState: { enabledClients, bridgeClientId: null as string | null },
    stringEmit: vi.fn(),
  };
});

vi.mock("../../src/state", () => ({ clientState }));
vi.mock("../../src/state/states/sttState", () => ({ sttState }));
vi.mock("../../src/socket/ioEmit", () => ({ stringEmit }));
vi.mock("../../src/stt/handlers", () => ({
  setSttEnabled: vi.fn((id: string, enabled: boolean) => {
    if (!clientState.client[id]) return false;
    if (enabled) {
      sttState.enabledClients.add(id);
    } else {
      sttState.enabledClients.delete(id);
    }
    return true;
  }),
}));

import { parseWhisperArg, whisperCommand } from "../../src/cmd/whisper";

const addClient = (id: string, enabled = false) => {
  clientState.client[id] = { index: 0 };
  if (enabled) {
    sttState.enabledClients.add(id);
  }
};

describe("whisperCommand", () => {
  beforeEach(() => {
    clientState.client = {};
    sttState.enabledClients.clear();
    stringEmit.mockClear();
  });

  test("引数の解釈", () => {
    expect(parseWhisperArg()).toBe("toggle");
    expect(parseWhisperArg("ON")).toBe("on");
    expect(parseWhisperArg("off")).toBe("off");
    expect(parseWhisperArg("true")).toBe("on");
    expect(parseWhisperArg("0")).toBe("off");
    expect(parseWhisperArg("invalid")).toBe("invalid");
  });

  test("引数なしは全端末を同じ状態へ揃える", () => {
    addClient("a", false);
    addClient("b", false);

    whisperCommand();

    expect(sttState.enabledClients.has("a")).toBe(true);
    expect(sttState.enabledClients.has("b")).toBe(true);
  });

  test("混在時は全端末ON、全員ONなら全端末OFFにする", () => {
    addClient("a", true);
    addClient("b", false);

    whisperCommand();
    expect(sttState.enabledClients.has("a")).toBe(true);
    expect(sttState.enabledClients.has("b")).toBe(true);

    whisperCommand();
    expect(sttState.enabledClients.has("a")).toBe(false);
    expect(sttState.enabledClients.has("b")).toBe(false);
  });

  test("ON/OFF 引数で全端末を明示指定する", () => {
    addClient("a", false);
    addClient("b", true);

    whisperCommand(["ON"]);
    expect(sttState.enabledClients.has("a")).toBe(true);
    expect(sttState.enabledClients.has("b")).toBe(true);

    whisperCommand(["OFF"]);
    expect(sttState.enabledClients.has("a")).toBe(false);
    expect(sttState.enabledClients.has("b")).toBe(false);
  });

  test("番号指定は対象端末だけを個別にトグルする", () => {
    addClient("a", false);
    addClient("b", true);

    whisperCommand([], ["a"]);

    expect(sttState.enabledClients.has("a")).toBe(true);
    expect(sttState.enabledClients.has("b")).toBe(true);
  });

  test("番号指定とON/OFF引数で対象端末だけを設定する", () => {
    addClient("a", false);
    addClient("b", true);

    whisperCommand(["OFF"], ["b"]);

    expect(sttState.enabledClients.has("a")).toBe(false);
    expect(sttState.enabledClients.has("b")).toBe(false);
  });

  test("存在しない端末は無視し、対象がいなければ何もしない", () => {
    addClient("a", false);

    whisperCommand([], ["missing"]);
    expect(sttState.enabledClients.size).toBe(0);

    whisperCommand([], ["a", undefined as unknown as string]);
    expect(sttState.enabledClients.has("a")).toBe(true);
  });

  test("不正な引数は source にエラーを返して状態を変えない", () => {
    addClient("a", false);

    whisperCommand(["MAYBE"], undefined, "c1");

    expect(stringEmit).toHaveBeenCalledWith(
      "WHISPER: invalid argument MAYBE",
      true,
      "c1",
    );
    expect(sttState.enabledClients.size).toBe(0);
  });

  test("クライアントが存在しない場合は何もしない", () => {
    whisperCommand();
    whisperCommand(["ON"]);
    expect(sttState.enabledClients.size).toBe(0);
  });
});
