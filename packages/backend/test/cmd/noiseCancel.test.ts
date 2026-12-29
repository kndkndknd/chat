import { beforeEach, describe, expect, test, vi } from "vitest";

const { clientState, noiseCancelEmit } = vi.hoisted(() => ({
  clientState: { client: {} as Record<string, any> },
  noiseCancelEmit: vi.fn(),
}));

vi.mock("../../src/state", () => ({ clientState }));
vi.mock("../../src/socket/ioEmit", () => ({ noiseCancelEmit }));

import { noiseCancel } from "../../src/cmd/noiseCancel";

const addClient = (id: string, noiseCancelValue: boolean) => {
  clientState.client[id] = { noiseCancel: noiseCancelValue };
};

describe("noiseCancel", () => {
  beforeEach(() => {
    clientState.client = {};
    noiseCancelEmit.mockClear();
  });

  test("全員OFFなら全員ONにする", () => {
    addClient("a", false);
    addClient("b", false);

    noiseCancel();

    expect(clientState.client.a.noiseCancel).toBe(true);
    expect(clientState.client.b.noiseCancel).toBe(true);
    expect(noiseCancelEmit).toHaveBeenCalledWith(true);
  });

  test("全員ONなら全員OFFにする", () => {
    addClient("a", true);
    addClient("b", true);

    noiseCancel();

    expect(clientState.client.a.noiseCancel).toBe(false);
    expect(clientState.client.b.noiseCancel).toBe(false);
    expect(noiseCancelEmit).toHaveBeenCalledWith(false);
  });

  test("混在時は全員ONに揃える", () => {
    addClient("a", true);
    addClient("b", false);

    noiseCancel();

    expect(clientState.client.a.noiseCancel).toBe(true);
    expect(clientState.client.b.noiseCancel).toBe(true);
    expect(noiseCancelEmit).toHaveBeenCalledWith(true);
  });

  test("target指定はその端末だけ反転する", () => {
    addClient("a", false);
    addClient("b", false);

    noiseCancel("a");

    expect(clientState.client.a.noiseCancel).toBe(true);
    expect(clientState.client.b.noiseCancel).toBe(false);
    expect(noiseCancelEmit).toHaveBeenCalledWith(true, "a");
  });

  test("存在しないtargetでは何もしない", () => {
    addClient("a", false);

    noiseCancel("missing");

    expect(clientState.client.a.noiseCancel).toBe(false);
    expect(noiseCancelEmit).not.toHaveBeenCalled();
  });

  test("クライアントがいない場合はemitしない", () => {
    noiseCancel();

    expect(noiseCancelEmit).not.toHaveBeenCalled();
  });
});
