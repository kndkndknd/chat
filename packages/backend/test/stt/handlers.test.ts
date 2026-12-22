import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { clientState } from "../../src/state/states/clientState";
import { ioState } from "../../src/state/states/ioState";
import { sttState } from "../../src/state/states/sttState";
import {
  handleSttAudio,
  handleSttClientConnect,
  handleSttDisconnect,
  handleSttResult,
  handleSttToggle,
  isSttBridgeConnect,
  registerSttBridge,
} from "../../src/stt/handlers";

type EmitRecord = { id?: string; event: string; data: unknown };

describe("stt handlers", () => {
  let emits: EmitRecord[];
  const registerClient = (id: string): void => {
    clientState.client[id] = {
      index: 0,
      ipAddress: "127.0.0.1",
      stream: true,
      urlPathName: "/",
      projection: false,
      position: { top: 0, left: 0, width: 100, height: 100 },
      mobile: false,
      self: false,
      snowLeopard: false,
      facedetection: false,
      hanged: false,
    } as any;
  };

  beforeEach(() => {
    emits = [];
    sttState.enabledClients.clear();
    sttState.bridgeClientId = null;
    for (const id of Object.keys(clientState.client)) {
      delete clientState.client[id];
    }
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
    sttState.enabledClients.clear();
    sttState.bridgeClientId = null;
    for (const id of Object.keys(clientState.client)) {
      delete clientState.client[id];
    }
  });

  test("bridge 接続判定は clientMode と urlPathName の両方を見る", () => {
    expect(
      isSttBridgeConnect({ clientMode: "sttBridge", urlPathName: "/stt" }),
    ).toBe(true);
    expect(isSttBridgeConnect({ urlPathName: "/stt" })).toBe(false);
    expect(
      isSttBridgeConnect({ clientMode: "sttBridge", urlPathName: "/" }),
    ).toBe(false);
  });

  test("registerSttBridge はトークン不一致を拒否する", () => {
    expect(
      registerSttBridge(
        { clientMode: "sttBridge", urlPathName: "/stt", sttToken: "wrong" },
        "bridge-1",
        { enabledDefault: false, bridgeToken: "secret" },
      ),
    ).toBe(false);
    expect(sttState.bridgeClientId).toBeNull();

    expect(
      registerSttBridge(
        { clientMode: "sttBridge", urlPathName: "/stt", sttToken: "secret" },
        "bridge-1",
        { enabledDefault: false, bridgeToken: "secret" },
      ),
    ).toBe(true);
    expect(sttState.bridgeClientId).toBe("bridge-1");
  });

  test("トグルと接続既定値は登録済みクライアントだけに適用する", () => {
    expect(handleSttToggle("unknown", { enabled: true })).toBe(false);
    registerClient("c1");
    registerClient("c2");

    handleSttClientConnect("c1", { enabledDefault: true, bridgeToken: null });
    expect(sttState.enabledClients.has("c1")).toBe(true);
    expect(sttState.enabledClients.has("c2")).toBe(false);

    expect(handleSttToggle("c2", { enabled: true })).toBe(true);
    expect(sttState.enabledClients.has("c2")).toBe(true);
    expect(handleSttToggle("c2", { enabled: false })).toBe(true);
    expect(sttState.enabledClients.has("c2")).toBe(false);

    expect(emits).toContainEqual({
      id: "c1",
      event: "sttStatusFromServer",
      data: { enabled: true, bridgeConnected: false },
    });
  });

  test("音声は有効クライアントかつ bridge 接続中のみ転送する", () => {
    registerClient("c1");
    const audio = new ArrayBuffer(16);

    expect(handleSttAudio("c1", { audio, sampleRate: 44100 })).toBe(false);
    handleSttToggle("c1", { enabled: true });
    expect(handleSttAudio("c1", { audio, sampleRate: 44100 })).toBe(false);

    registerSttBridge(
      { clientMode: "sttBridge", urlPathName: "/stt" },
      "bridge-1",
      { enabledDefault: false, bridgeToken: null },
    );
    emits = [];
    expect(handleSttAudio("c1", { audio, sampleRate: 44100 })).toBe(true);
    expect(emits).toEqual([
      {
        id: "bridge-1",
        event: "sttAudioFromServer",
        data: { clientId: "c1", audio, sampleRate: 44100 },
      },
    ]);
  });

  test("結果は現在の bridge からのみ受け付け、登録済み clientId を検証して全員へ配信する", () => {
    registerClient("c1");
    registerSttBridge(
      { clientMode: "sttBridge", urlPathName: "/stt" },
      "bridge-1",
      { enabledDefault: false, bridgeToken: null },
    );
    emits = [];

    expect(
      handleSttResult("other", { clientId: "c1", text: "hello", t: 1 }),
    ).toBe(false);
    expect(
      handleSttResult("bridge-1", {
        clientId: "unknown",
        text: "hello",
        t: 1,
      }),
    ).toBe(false);
    expect(handleSttResult("bridge-1", { clientId: "c1", text: "hello", t: 1 }))
      .toBe(true);
    expect(emits).toEqual([
      {
        event: "sttFromServer",
        data: { text: "hello", from: "c1", t: 1 },
      },
    ]);
  });

  test("bridge 切断時は STT 状態をクリアし有効クライアントへ STT: OFF を通知する", () => {
    registerClient("c1");
    registerClient("c2");
    handleSttToggle("c1", { enabled: true });
    registerSttBridge(
      { clientMode: "sttBridge", urlPathName: "/stt" },
      "bridge-1",
      { enabledDefault: false, bridgeToken: null },
    );
    emits = [];

    handleSttDisconnect("bridge-1");

    expect(sttState.bridgeClientId).toBeNull();
    expect(sttState.enabledClients.size).toBe(0);
    expect(emits).toContainEqual({
      id: "c1",
      event: "stringsFromServer",
      data: { strings: "STT: OFF", timeout: true },
    });
    expect(emits).toContainEqual({
      id: "c1",
      event: "sttStatusFromServer",
      data: { enabled: false, bridgeConnected: false },
    });
    expect(emits).toContainEqual({
      id: "c2",
      event: "sttStatusFromServer",
      data: { enabled: false, bridgeConnected: false },
    });
  });

  test("通常クライアント切断時は有効一覧から除去する", () => {
    registerClient("c1");
    handleSttToggle("c1", { enabled: true });
    handleSttDisconnect("c1");
    expect(sttState.enabledClients.has("c1")).toBe(false);
  });
});
