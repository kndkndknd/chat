import { describe, expect, test } from "vitest";
import {
  isConnectData,
  isSttAudioData,
  isSttResultData,
  isSttToggleData,
} from "../../src/socket/validateMessage";

describe("STT message validation", () => {
  test("isConnectData は optional な sttToken を許可する", () => {
    expect(
      isConnectData({
        clientMode: "sttBridge",
        urlPathName: "/stt",
        sttToken: "secret",
      }),
    ).toBe(true);
    expect(isConnectData({ urlPathName: "/stt", sttToken: 1 })).toBe(false);
  });

  test("isSttToggleData", () => {
    expect(isSttToggleData({ enabled: true })).toBe(true);
    expect(isSttToggleData({ enabled: "true" })).toBe(false);
    expect(isSttToggleData(null)).toBe(false);
  });

  test("isSttAudioData は Float32 長・サイズ・サンプルレートを検証する", () => {
    expect(
      isSttAudioData({ audio: new ArrayBuffer(16), sampleRate: 44100 }),
    ).toBe(true);
    expect(
      isSttAudioData({ audio: new ArrayBuffer(6), sampleRate: 44100 }),
    ).toBe(false);
    expect(
      isSttAudioData({ audio: new ArrayBuffer(0), sampleRate: 44100 }),
    ).toBe(false);
    expect(
      isSttAudioData({ audio: new ArrayBuffer(16), sampleRate: 0 }),
    ).toBe(false);
    expect(
      isSttAudioData({ audio: new ArrayBuffer(16), sampleRate: 192001 }),
    ).toBe(false);
    expect(
      isSttAudioData({
        audio: new ArrayBuffer(4 * 1024 * 1024 + 4),
        sampleRate: 44100,
      }),
    ).toBe(false);
  });

  test("isSttResultData", () => {
    expect(
      isSttResultData({ clientId: "c1", text: "hello", t: 1 }),
    ).toBe(true);
    expect(isSttResultData({ clientId: "c1", text: "hello" })).toBe(true);
    expect(isSttResultData({ clientId: "", text: "hello" })).toBe(false);
    expect(isSttResultData({ clientId: "c1", text: "" })).toBe(false);
    expect(isSttResultData({ clientId: "c1", text: "a".repeat(4097) })).toBe(
      false,
    );
    expect(
      isSttResultData({ clientId: "c1", text: "hello", t: Number.NaN }),
    ).toBe(false);
  });
});
