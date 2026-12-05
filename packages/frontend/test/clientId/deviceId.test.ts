import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const DEVICE_ID_KEY = "chat.deviceId";

describe("getDeviceId", () => {
  let store: Record<string, string>;

  beforeEach(() => {
    vi.resetModules();
    store = {};
    (globalThis as any).window.localStorage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    };
    vi.stubGlobal("crypto", { randomUUID: () => "uuid-for-test" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as any).window.localStorage;
  });

  test("保存済みの端末IDを返す", async () => {
    store[DEVICE_ID_KEY] = "saved-device-id";
    const { getDeviceId } = await import("../../src/clientId");

    expect(getDeviceId()).toBe("saved-device-id");
  });

  test("未保存なら生成して localStorage に保存し、以後は同じ値を返す", async () => {
    const { getDeviceId } = await import("../../src/clientId");

    expect(getDeviceId()).toBe("uuid-for-test");
    expect(store[DEVICE_ID_KEY]).toBe("uuid-for-test");
    expect(getDeviceId()).toBe("uuid-for-test");
  });

  test("localStorage が使えない場合は undefined を返す", async () => {
    (globalThis as any).window.localStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    const { getDeviceId } = await import("../../src/clientId");

    expect(getDeviceId()).toBeUndefined();
  });

  test("保存値が長すぎる場合は生成し直す", async () => {
    store[DEVICE_ID_KEY] = "x".repeat(129);
    const { getDeviceId } = await import("../../src/clientId");

    expect(getDeviceId()).toBe("uuid-for-test");
    expect(store[DEVICE_ID_KEY]).toBe("uuid-for-test");
  });
});
