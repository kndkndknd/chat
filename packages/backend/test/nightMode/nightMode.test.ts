import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  broadcastClientSettings: vi.fn(),
  stopScenarioItsuki: vi.fn(),
  stopAllScenarioTimers: vi.fn(),
  timelapseEmit: vi.fn(),
  blackModeEmit: vi.fn(),
  masterMuteEmit: vi.fn(),
}));

vi.mock("../../src/clientSetting/clientSettingsEmit", () => ({
  broadcastClientSettings: mocks.broadcastClientSettings,
}));
vi.mock("../../src/scenario/scenarioItsuki", () => ({
  stopScenarioItsuki: mocks.stopScenarioItsuki,
}));
vi.mock("../../src/scenario/execScenario", () => ({
  stopAllScenarioTimers: mocks.stopAllScenarioTimers,
}));
vi.mock("../../src/socket/ioEmit", () => ({
  timelapseEmit: mocks.timelapseEmit,
  blackModeEmit: mocks.blackModeEmit,
  masterMuteEmit: mocks.masterMuteEmit,
}));

import {
  applyNightModeToClient,
  disableNightMode,
  enableNightMode,
  isNightModeActive,
} from "../../src/nightMode/nightMode";
import { clientState } from "../../src/state/states/clientState";

const createClient = (facedetection: boolean) =>
  ({
    ipAddress: "10.0.0.1",
    urlPathName: "/1",
    projection: false,
    stream: true,
    mobile: false,
    position: { top: 0, left: 0, width: 100, height: 100 },
    self: false,
    snowLeopard: false,
    index: 0,
    facedetection,
    hanged: false,
  }) as any;

describe("nightMode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.client = {};
  });

  afterEach(() => {
    if (isNightModeActive()) disableNightMode();
    clientState.client = {};
    vi.clearAllMocks();
  });

  it("有効化時に顔認識・シナリオ・タイムラプス・画面・音声を止め、解除時に復元する", () => {
    clientState.client.a = createClient(true);
    clientState.client.b = createClient(false);

    enableNightMode();

    expect(isNightModeActive()).toBe(true);
    expect(clientState.client.a.facedetection).toBe(false);
    expect(clientState.client.b.facedetection).toBe(false);
    expect(mocks.broadcastClientSettings).toHaveBeenCalledTimes(1);
    expect(mocks.stopScenarioItsuki).toHaveBeenCalledTimes(1);
    expect(mocks.stopAllScenarioTimers).toHaveBeenCalledTimes(1);
    expect(mocks.timelapseEmit).toHaveBeenCalledWith("FALSE");
    expect(mocks.blackModeEmit).toHaveBeenCalledWith(true);
    expect(mocks.masterMuteEmit).toHaveBeenCalledWith(true);

    vi.clearAllMocks();
    disableNightMode();

    expect(isNightModeActive()).toBe(false);
    expect(clientState.client.a.facedetection).toBe(true);
    expect(clientState.client.b.facedetection).toBe(false);
    expect(mocks.broadcastClientSettings).toHaveBeenCalledTimes(1);
    expect(mocks.timelapseEmit).toHaveBeenCalledWith("TRUE");
    expect(mocks.blackModeEmit).toHaveBeenCalledWith(false);
    expect(mocks.masterMuteEmit).toHaveBeenCalledWith(false);
  });

  it("二重有効化しても移行前の顔認識設定を上書きしない", () => {
    clientState.client.a = createClient(true);

    enableNightMode();
    enableNightMode();
    disableNightMode();

    expect(clientState.client.a.facedetection).toBe(true);
  });

  it("ナイトモード中の新規接続端末には個別に適用し、解除時に復元する", () => {
    clientState.client.a = createClient(true);
    enableNightMode();
    vi.clearAllMocks();

    clientState.client.late = createClient(true);
    applyNightModeToClient("late");

    expect(clientState.client.late.facedetection).toBe(false);
    expect(mocks.timelapseEmit).toHaveBeenCalledWith("FALSE", "late");
    expect(mocks.blackModeEmit).toHaveBeenCalledWith(true, "late");
    expect(mocks.masterMuteEmit).toHaveBeenCalledWith(true, "late");

    disableNightMode();

    expect(clientState.client.late.facedetection).toBe(true);
  });

  it("非作動中の解除では何もしない", () => {
    disableNightMode();

    expect(mocks.broadcastClientSettings).not.toHaveBeenCalled();
    expect(mocks.timelapseEmit).not.toHaveBeenCalled();
    expect(mocks.blackModeEmit).not.toHaveBeenCalled();
    expect(mocks.masterMuteEmit).not.toHaveBeenCalled();
  });

  it("非作動中の新規接続には暗転・ミュート解除を送る", () => {
    clientState.client.a = createClient(true);

    applyNightModeToClient("a");

    expect(clientState.client.a.facedetection).toBe(true);
    expect(mocks.blackModeEmit).toHaveBeenCalledWith(false, "a");
    expect(mocks.masterMuteEmit).toHaveBeenCalledWith(false, "a");
    expect(mocks.timelapseEmit).not.toHaveBeenCalled();
  });
});
