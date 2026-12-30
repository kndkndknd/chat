import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { stringEmitMock } = vi.hoisted(() => ({
  stringEmitMock: vi.fn(),
}));

vi.mock("../../src/socket/ioEmit", () => ({
  stringEmit: stringEmitMock,
}));

import {
  buildStatusStreams,
  buildStatusText,
  collectClientStatuses,
  collectGlobalStatus,
  collectStatusData,
  collectStreamStatuses,
  formatClientStatus,
  formatStreamStatus,
  formatTotalStatus,
  isStatusCommand,
  runStatusCommand,
  type ClientStatus,
  type GlobalStatus,
  type StreamStatus,
} from "../../src/cmd/status";
import { streamList } from "../../src/data";
import {
  bpmState,
  clientState,
  cmdState,
  flagState,
  glitchState,
  sampleRateState,
  streamState,
} from "../../src/state";
import { projectState } from "../../src/state/states/projectState";
import { sttState } from "../../src/state/states/sttState";

const initialStreamList = [...streamList];

const makeClient = (index: number) => ({
  ipAddress: "127.0.0.1",
  urlPathName: "/",
  stream: true,
  videoChatTarget: true,
  projection: false,
  mobile: false,
  position: { top: 0, left: 0, width: 1920, height: 1080 },
  self: false,
  snowLeopard: false,
  index,
  facedetection: false,
  hanged: false,
  noiseCancel: false,
  torchSupported: true,
});

const makeBpmState = (
  gridFlags: Record<string, boolean> = {},
  quantizeFlags: Record<string, boolean> = {},
) => ({
  bpm: 60,
  METRONOME: { beat: 4, flag: false },
  MODULATION: { beat: 4, flag: false },
  TORCH: { flag: false, type: "STEADY" as const, beat: 4 },
  stream: Object.fromEntries(
    ["CHAT", "PLAYBACK", "TIMELAPSE", "EMPTY"].map((stream) => [
      stream,
      {
        beat: 4,
        gridFlag: gridFlags[stream] ?? false,
        quantizeFlag: quantizeFlags[stream] ?? false,
      },
    ]),
  ),
});

const resetState = () => {
  clientState.client = {};
  for (const id of Object.keys(bpmState)) delete bpmState[id];
  cmdState.VOICE = [];
  cmdState.FADE.IN = 0;
  cmdState.FADE.OUT = 0;
  cmdState.PORTAMENT = 0;
  cmdState.voiceLang = "en-US";
  cmdState.CLICKFREQ = 440;
  flagState.mute = false;
  flagState.emoji = false;
  flagState.vosk = true;
  streamState.basisBufferSize = 8192;
  streamState.floating = false;
  streamState.tile = false;
  streamState.random = { CHAT: false, PLAYBACK: false, TIMELAPSE: false };
  sampleRateState.sampleRate = {
    CHAT: 44100,
    PLAYBACK: 44100,
    TIMELAPSE: 44100,
    EMPTY: 44100,
  };
  sampleRateState.randomrate = {
    CHAT: false,
    PLAYBACK: false,
    TIMELAPSE: false,
    EMPTY: false,
  };
  sampleRateState.randomratemode = "random";
  glitchState.glitch = { CHAT: false, PLAYBACK: false, TIMELAPSE: false };
  projectState.enabled = false;
  sttState.enabledClients.clear();
  sttState.bridgeClientId = null;
  streamList.splice(0, streamList.length, ...initialStreamList);
};

describe("status commands", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetState();
  });

  afterEach(() => {
    resetState();
  });

  test("対象コマンドを判定できる", () => {
    expect(isStatusCommand("CLIENT STATUS")).toBe(true);
    expect(isStatusCommand("STREAM STATUS")).toBe(true);
    expect(isStatusCommand("TOTAL STATUS")).toBe(true);
    expect(isStatusCommand("CLIENT")).toBe(false);
    expect(isStatusCommand("STATUS")).toBe(false);
  });

  test("対象ストリームは CHAT 先頭で重複を除く", () => {
    expect(
      buildStatusStreams(["PLAYBACK", "TIMELAPSE", "EMPTY", "UPLOAD1", "CHAT"]),
    ).toEqual(["CHAT", "PLAYBACK", "TIMELAPSE", "EMPTY", "UPLOAD1"]);
  });

  test("クライアント状態を index 昇順で収集する", () => {
    const clientB = makeClient(2);
    clientB.videoChatTarget = false;
    clientState.client = {
      b: clientB,
      a: makeClient(0),
      c: makeClient(1),
    };
    bpmState["a"] = makeBpmState(
      { CHAT: true, PLAYBACK: false },
      { PLAYBACK: true },
    ) as any;
    bpmState["b"] = makeBpmState({ EMPTY: true }) as any;
    cmdState.VOICE = ["a"];
    sttState.enabledClients.add("a");

    const clients = collectClientStatuses();

    expect(clients.map((client) => client.id)).toEqual(["a", "c", "b"]);
    expect(clients[0].bpm).toBe(60);
    expect(clients[0].voice).toBe(true);
    expect(clients[0].stt).toBe(true);
    expect(clients[1].stt).toBe(false);
    expect(clients[0].videoChatTarget).toBe(true);
    expect(clients[2].videoChatTarget).toBe(false);
    expect(clients[0].streams).toEqual([
      { stream: "CHAT", gridFlag: true, quantizeFlag: false },
      { stream: "PLAYBACK", gridFlag: false, quantizeFlag: true },
      { stream: "TIMELAPSE", gridFlag: false, quantizeFlag: false },
      { stream: "EMPTY", gridFlag: false, quantizeFlag: false },
    ]);
    expect(clients[1].bpm).toBeUndefined();
    expect(clients[1].streams[0]).toEqual({
      stream: "CHAT",
      gridFlag: undefined,
      quantizeFlag: undefined,
    });
  });

  test("クライアント状態を整形する", () => {
    const clients: ClientStatus[] = [
      {
        id: "c1",
        index: 0,
        stream: true,
        videoChatTarget: true,
        projection: false,
        facedetection: true,
        noiseCancel: false,
        stt: true,
        torchSupported: true,
        bpm: 60,
        voice: false,
        streams: [
          { stream: "CHAT", gridFlag: false, quantizeFlag: false },
          { stream: "PLAYBACK", gridFlag: true, quantizeFlag: undefined },
        ],
      },
    ];

    expect(formatClientStatus(clients)).toBe(
      [
        "CLIENT STATUS",
        "[0] stream=1 proj=0 face=1 nc=0 stt=1 torch=1 bpm=60 voice=0 videochat=1",
        "STREAMS CHAT G=0 Q=0 | PLAYBACK G=1 Q=-",
      ].join("\n"),
    );
  });

  test("クライアントが無い場合の表示", () => {
    expect(formatClientStatus([])).toBe("CLIENT STATUS\nCLIENT: none");
  });

  test("ストリーム状態を収集する", () => {
    clientState.client = { a: makeClient(0), b: makeClient(2) };
    bpmState["a"] = makeBpmState({ CHAT: true, PLAYBACK: true }) as any;
    bpmState["b"] = makeBpmState({ CHAT: true }) as any;
    sampleRateState.sampleRate.CHAT = 48000;
    sampleRateState.randomrate.CHAT = true;
    glitchState.glitch.PLAYBACK = true;
    streamState.random.CHAT = true;

    const streams = collectStreamStatuses();
    const chat = streams.find((item) => item.stream === "CHAT");
    const playback = streams.find((item) => item.stream === "PLAYBACK");

    expect(chat).toMatchObject({
      sampleRate: 48000,
      randomRate: true,
      glitch: false,
      randomOrder: true,
      gridClients: [0, 2],
    });
    expect(playback).toMatchObject({
      glitch: true,
      gridClients: [0],
    });
  });

  test("ストリーム状態を整形する", () => {
    const streams: StreamStatus[] = [
      {
        stream: "CHAT",
        sampleRate: 44100,
        randomRate: true,
        glitch: false,
        randomOrder: true,
        gridClients: [0, 2],
      },
      {
        stream: "PLAYBACK",
        sampleRate: undefined,
        randomRate: undefined,
        glitch: undefined,
        randomOrder: undefined,
        gridClients: [],
      },
    ];

    expect(formatStreamStatus(streams)).toBe(
      [
        "STREAM STATUS",
        "CHAT rate=44100 rateRnd=1 glitch=0 orderRnd=1 grid=0,2",
        "PLAYBACK rate=- rateRnd=- glitch=- orderRnd=- grid=-",
      ].join("\n"),
    );
  });

  test("全体設定を収集して整形する", () => {
    cmdState.FADE.IN = 5;
    cmdState.FADE.OUT = 3;
    cmdState.PORTAMENT = 2;
    cmdState.voiceLang = "ja-JP";
    cmdState.CLICKFREQ = 528;
    flagState.mute = true;
    flagState.emoji = true;
    flagState.vosk = false;
    streamState.basisBufferSize = 16384;
    streamState.floating = true;
    streamState.tile = true;
    sampleRateState.randomratemode = "uniform";
    projectState.enabled = true;
    sttState.bridgeClientId = "bridge-1";

    const global: GlobalStatus = collectGlobalStatus();
    expect(global).toMatchObject({
      fadeIn: 5,
      fadeOut: 3,
      portament: 2,
      voiceLang: "ja-JP",
      clickFreq: 528,
      mute: true,
      emoji: true,
      vosk: false,
      sttBridge: true,
      bufferSize: 16384,
      floating: true,
      tile: true,
      randomRateMode: "uniform",
      project: true,
    });
    expect(formatTotalStatus(global)).toBe(
      [
        "TOTAL STATUS",
        "FADE IN=5 OUT=3",
        "PORTAMENT=2",
        "VOICE_LANG=ja-JP",
        "CLICKFREQ=528",
        "MUTE=ON",
        "EMOJI=ON",
        "VOSK=OFF",
        "STT_BRIDGE=ON",
        "BUFFERSIZE=16384",
        "FLOATING=1 TILE=1",
        "RANDOMRATE_MODE=uniform",
        "PROJECT=ON",
      ].join("\n"),
    );
  });

  test("TOTAL STATUS は全体設定のみを返す", () => {
    expect(buildStatusText("TOTAL STATUS")).toBe(formatTotalStatus());
  });

  test("collectStatusData は3つの収集結果をまとめる", () => {
    clientState.client = { a: makeClient(0) };
    bpmState["a"] = makeBpmState({ CHAT: true }) as any;
    flagState.mute = true;

    const data = collectStatusData();

    expect(data.clients).toEqual(collectClientStatuses());
    expect(data.streams).toEqual(collectStreamStatuses());
    expect(data.global).toEqual(collectGlobalStatus());
    expect(data.global.mute).toBe(true);
  });

  test("STATUS は入力端末のみへ timeout=false・左詰めで送る", () => {
    const text = runStatusCommand("TOTAL STATUS", "input-client");
    expect(stringEmitMock).toHaveBeenCalledWith(text, false, "input-client", {
      align: "left",
    });
  });
});
