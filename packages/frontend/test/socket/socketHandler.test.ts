import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  emojiState: vi.fn(),
  erasePrint: vi.fn(),
  textPrint: vi.fn(),
  showImage: vi.fn(),
  flickering: vi.fn(),
  drawTile: vi.fn(),
  clearTiles: vi.fn(),
  stopCmd: vi.fn(),
  cmdFromServer: vi.fn(),
  quantizeFromServer: vi.fn(),
  playPendingQuantizeChunk: vi.fn(),
  quantizeParamFromServer: vi.fn(),
  chatReq: vi.fn(),
  requestChatInput: vi.fn(),
  recordReqFromServer: vi.fn(),
  streamPlay: vi.fn(),
  playAudioStream: vi.fn(),
  playFaceDetectBuffer: vi.fn(),
  playFaceDetectStreamBuffer: vi.fn(),
  setGainUI: vi.fn(),
  applyGlobalGain: vi.fn(),
  wholeCmd: vi.fn(),
  initFaceDetection: vi.fn(),
  stopFaceDetection: vi.fn(),
  blockFaceDetection: vi.fn(),
  recordAll: vi.fn(),
  uploadRecording: vi.fn(),
  playRecording: vi.fn(),
  handleVideoChatRequest: vi.fn(async () => undefined),
  handleVideoChatMirror: vi.fn(),
  stopVideoChat: vi.fn(),
  handleVideoRecordRequest: vi.fn(async () => undefined),
  stopVideoRecord: vi.fn(),
  handleVideoPlayback: vi.fn(),
  handleVideoPlaybackMirror: vi.fn(),
  stopVideoPlayback: vi.fn(),
  bpmFromServer: vi.fn(),
  loopClear: vi.fn(),
  loopToggle: vi.fn(),
  streamReq: vi.fn(),
  voice: vi.fn(),
  mute: vi.fn(),
  cleanupTorch: vi.fn(),
  handleTorchCommand: vi.fn(),
  updateTorchBpm: vi.fn(),
}));

vi.mock("../../src/canvasEvent", () => ({
  emojiState: mocks.emojiState,
  erasePrint: mocks.erasePrint,
  textPrint: mocks.textPrint,
  showImage: mocks.showImage,
  flickering: mocks.flickering,
  drawTile: mocks.drawTile,
  clearTiles: mocks.clearTiles,
}));
vi.mock("../../src/cmd", () => ({
  stopCmd: mocks.stopCmd,
  cmdFromServer: mocks.cmdFromServer,
}));
vi.mock("../../src/quantize/quantizeFromServer", () => ({
  quantizeFromServer: mocks.quantizeFromServer,
  playPendingQuantizeChunk: mocks.playPendingQuantizeChunk,
}));
vi.mock("../../src/quantize/quantizeParamFromServer", () => ({
  quantizeParamFromServer: mocks.quantizeParamFromServer,
}));
vi.mock("../../src/stream", () => ({
  chatReq: mocks.chatReq,
  requestChatInput: mocks.requestChatInput,
  recordReqFromServer: mocks.recordReqFromServer,
  streamPlay: mocks.streamPlay,
  playAudioStream: mocks.playAudioStream,
  playFaceDetectBuffer: mocks.playFaceDetectBuffer,
  playFaceDetectStreamBuffer: mocks.playFaceDetectStreamBuffer,
}));
vi.mock("../../src/ui/gainUI", () => ({ setGainUI: mocks.setGainUI }));
vi.mock("../../src/webaudio/params/applyGlobalGain", () => ({
  applyGlobalGain: mocks.applyGlobalGain,
}));
vi.mock("../../src/cmd/wholeCmd", () => ({ wholeCmd: mocks.wholeCmd }));
vi.mock("../../src/faceApi", () => ({
  initFaceDetection: mocks.initFaceDetection,
  stopFaceDetection: mocks.stopFaceDetection,
  blockFaceDetection: mocks.blockFaceDetection,
}));
vi.mock("../../src/mediaRecorder", () => ({
  recordAll: mocks.recordAll,
  uploadRecording: mocks.uploadRecording,
  playRecording: mocks.playRecording,
  handleVideoChatRequest: mocks.handleVideoChatRequest,
  handleVideoChatMirror: mocks.handleVideoChatMirror,
  stopVideoChat: mocks.stopVideoChat,
  handleVideoRecordRequest: mocks.handleVideoRecordRequest,
  stopVideoRecord: mocks.stopVideoRecord,
  handleVideoPlayback: mocks.handleVideoPlayback,
  handleVideoPlaybackMirror: mocks.handleVideoPlaybackMirror,
  stopVideoPlayback: mocks.stopVideoPlayback,
}));
vi.mock("../../src/quantize/bpmFromServer", () => ({
  bpmFromServer: mocks.bpmFromServer,
}));
vi.mock("../../src/stream/loop/loopToggle", () => ({
  loopClear: mocks.loopClear,
  loopToggle: mocks.loopToggle,
}));
vi.mock("../../src/stream/streamReq", () => ({ streamReq: mocks.streamReq }));
vi.mock("../../src/voice", () => ({ voice: mocks.voice }));
vi.mock("../../src/webaudio", () => ({ mute: mocks.mute }));
vi.mock("../../src/stream/torch", () => ({
  cleanupTorch: mocks.cleanupTorch,
  handleTorchCommand: mocks.handleTorchCommand,
  updateTorchBpm: mocks.updateTorchBpm,
}));

import { socket } from "../../src/socket";
import {
  canvasState,
  chatRoleState,
  faceDetectStreamBuffers,
  noiseCancelState,
  quantizeState,
  socketState,
  sttState,
  streamFlagState,
} from "../../src/state";

type Handler = (data?: any) => void;

describe("socket handler wiring", () => {
  const handlers = new Map<string, Handler[]>();
  let fakeSocket: {
    id: string;
    socketId: string;
    on: ReturnType<typeof vi.fn>;
    emit: ReturnType<typeof vi.fn>;
  };

  const fire = (event: string, data?: any): void => {
    (handlers.get(event) ?? []).forEach((handler) => handler(data));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    handlers.clear();
    fakeSocket = {
      id: "c1",
      socketId: "c1",
      on: vi.fn((event: string, handler: Handler) => {
        handlers.set(event, [...(handlers.get(event) ?? []), handler]);
      }),
      emit: vi.fn(),
    };
    socketState.socket = fakeSocket as any;
    canvasState.stringsClient = "";
    chatRoleState.in = true;
    chatRoleState.out = true;
    for (const key of Object.keys(streamFlagState)) {
      streamFlagState[key] = false;
    }
    sttState.enabled = false;
    sttState.bridgeConnected = false;
    for (const key of Object.keys(faceDetectStreamBuffers)) {
      delete faceDetectStreamBuffers[key];
    }
    noiseCancelState.modeEnabled = false;
    socket();
  });

  afterEach(() => {
    socketState.socket = null as any;
    sttState.enabled = false;
    sttState.bridgeConnected = false;
    for (const key of Object.keys(faceDetectStreamBuffers)) {
      delete faceDetectStreamBuffers[key];
    }
  });

  it("主要なサーバーイベントを登録する", () => {
    const events = fakeSocket.on.mock.calls.map(([event]) => event);

    expect(events).toEqual(
      expect.arrayContaining([
        "connected",
        "cmdFromServer",
        "chatFromServer",
        "streamFromServer",
        "bpmFromServer",
        "loopToggleFromServer",
        "clientSettingsFromServer",
        "playFaceDetectChatFromServer",
        "playFaceDetectStreamFromServer",
        "faceDetectStreamBufferFromServer",
        "sttFromServer",
        "sttStatusFromServer",
        "torchCmdFromServer",
      ]),
    );
  });

  it("chatRoleFromServer は CHAT の IN/OUT 役割を更新する", () => {
    fire("chatRoleFromServer", { in: false, out: true });
    expect(chatRoleState.in).toBe(false);
    expect(chatRoleState.out).toBe(true);

    fire("chatRoleFromServer", { in: true, out: false });
    expect(chatRoleState.in).toBe(true);
    expect(chatRoleState.out).toBe(false);
  });

  it("sttFromServer はテキストを canvas に表示する", () => {
    fire("sttFromServer", { text: "こんにちは", from: "c1", t: 1 });

    expect(mocks.textPrint).toHaveBeenCalledWith(
      "こんにちは",
      expect.objectContaining({ timeout: true }),
    );
  });

  it("sttStatusFromServer は STT 状態を更新する", () => {
    fire("sttStatusFromServer", { enabled: true, bridgeConnected: true });

    expect(sttState.enabled).toBe(true);
    expect(sttState.bridgeConnected).toBe(true);

    fire("sttStatusFromServer", { enabled: false, bridgeConnected: false });
    expect(sttState.enabled).toBe(false);
    expect(sttState.bridgeConnected).toBe(false);
  });

  it("playFaceDetectChatFromServer は保持中の chat バッファ再生を呼び出す", () => {
    fire("playFaceDetectChatFromServer");

    expect(mocks.playFaceDetectBuffer).toHaveBeenCalledTimes(1);
  });

  it("playFaceDetectStreamFromServer は指定 source の保存バッファ再生を呼び出す", () => {
    fire("playFaceDetectStreamFromServer", { source: "PLAYBACK" });

    expect(mocks.playFaceDetectStreamBuffer).toHaveBeenCalledTimes(1);
    expect(mocks.playFaceDetectStreamBuffer).toHaveBeenCalledWith("PLAYBACK");
  });

  it("playFaceDetectStreamFromServer は source が無くても呼び出す", () => {
    fire("playFaceDetectStreamFromServer");

    expect(mocks.playFaceDetectStreamBuffer).toHaveBeenCalledWith(undefined);
  });

  it("faceDetectStreamBufferFromServer は再生せずストリーム別に1バッファだけ保存する", () => {
    const first = {
      source: "PLAYBACK",
      audio: new ArrayBuffer(4),
      video: "first",
      sampleRate: 44100,
      glitch: false,
      bufferSize: 1,
      duration: 0.1,
    };
    const second = {
      ...first,
      audio: new Float32Array([0.5]).buffer,
      video: "second",
      sampleRate: 22050,
    };

    fire("faceDetectStreamBufferFromServer", first);
    fire("faceDetectStreamBufferFromServer", second);

    expect(Object.keys(faceDetectStreamBuffers)).toEqual(["PLAYBACK"]);
    expect(faceDetectStreamBuffers.PLAYBACK.audio).toBeInstanceOf(Float32Array);
    expect(Array.from(faceDetectStreamBuffers.PLAYBACK.audio)).toEqual([0.5]);
    expect(faceDetectStreamBuffers.PLAYBACK.video).toBe("second");
    expect(faceDetectStreamBuffers.PLAYBACK.sampleRate).toBe(22050);
    expect(mocks.streamPlay).not.toHaveBeenCalled();
    expect(mocks.playAudioStream).not.toHaveBeenCalled();
    expect(mocks.streamReq).not.toHaveBeenCalled();
  });

  it("connected で gainReqFromClient を送る", () => {
    fire("connected");

    expect(fakeSocket.emit).toHaveBeenCalledWith("gainReqFromClient");
  });

  it("cmdFromServer はコマンドを適用して入力をクリアする", () => {
    canvasState.stringsClient = "ABC";
    const cmd = { cmd: "BASS", flag: true };

    fire("cmdFromServer", cmd);

    expect(mocks.cmdFromServer).toHaveBeenCalledWith(cmd);
    expect(canvasState.stringsClient).toBe("");
  });

  it("loopToggleFromServer / loopClearFromServer は LOOP 状態を更新する", () => {
    fire("loopToggleFromServer", { stream: "PLAYBACK", target: "c1" });
    fire("loopClearFromServer", { stream: "PLAYBACK", target: "c1" });

    expect(mocks.loopToggle).toHaveBeenCalledWith("PLAYBACK", "c1");
    expect(mocks.loopClear).toHaveBeenCalledWith("PLAYBACK", "c1");
  });

  it("muteReqFromServer は mute を更新する", () => {
    fire("muteReqFromServer", { flag: true });

    expect(mocks.mute).toHaveBeenCalledWith(true);
  });

  it("noiseCancelFromServer は ON/OFF を2秒表示する", () => {
    fire("noiseCancelFromServer", { bool: true });
    expect(mocks.textPrint).toHaveBeenCalledWith("NOISECANCEL ON", {
      timeout: true,
      timeoutDuration: 2000,
    });

    fire("noiseCancelFromServer", { bool: false });
    expect(mocks.textPrint).toHaveBeenCalledWith("NOISECANCEL OFF", {
      timeout: true,
      timeoutDuration: 2000,
    });
  });

  it("clientSettingsFromServer は顔認識の開始・停止を切り替える", () => {
    mocks.initFaceDetection.mockResolvedValue(undefined);

    fire("clientSettingsFromServer", { facedetection: true, hanged: false });
    expect(mocks.initFaceDetection).toHaveBeenCalledTimes(1);

    fire("clientSettingsFromServer", { facedetection: false, hanged: false });
    expect(mocks.stopFaceDetection).toHaveBeenCalledTimes(1);
  });

  it("bpmFromServer / quantizeFromServer を対応する処理へ渡す", () => {
    const bpm = { bpm: 120, source: ["CHAT"] };
    fire("bpmFromServer", bpm);
    expect(mocks.bpmFromServer).toHaveBeenCalledWith(bpm);
    expect(mocks.updateTorchBpm).toHaveBeenCalledWith(120);

    const quantize = { stream: {} } as any;
    fire("quantizeFromServer", quantize);
    expect(mocks.quantizeFromServer).toHaveBeenCalledWith(quantize);
  });

  it("torchCmdFromServer は torch ハンドラへ渡す", () => {
    const cmd = { mode: "blink", bpm: 120 };
    fire("torchCmdFromServer", cmd);

    expect(mocks.handleTorchCommand).toHaveBeenCalledWith(cmd);
  });

  it("disconnect で torch をクリーンアップする", () => {
    fire("disconnect");

    expect(mocks.cleanupTorch).toHaveBeenCalledTimes(1);
  });

  it("chatFromServer はストリームを再生して次チャンクを要求する", () => {
    quantizeState.stream.CHAT.flag = false;
    const data = {
      audio: new ArrayBuffer(4),
      sampleRate: 44100,
      glitch: false,
      bufferSize: 8192,
      video: "",
      source: "CHAT",
    };

    fire("chatFromServer", data);

    expect(mocks.streamPlay).toHaveBeenCalledWith(
      "CHAT",
      expect.objectContaining({ source: "CHAT", sampleRate: 44100 }),
    );
    expect(mocks.streamReq).toHaveBeenCalledWith(
      fakeSocket,
      "CHAT",
      expect.objectContaining({ source: "CHAT" }),
      "CHAT",
    );
  });

  it("streamFromServer は対象ストリームのフラグを立てて再生する", () => {
    const data = {
      source: "PLAYBACK",
      audio: new Float32Array(1),
      sampleRate: 44100,
      glitch: false,
      bufferSize: 8192,
    };

    fire("streamFromServer", data);

    expect(mocks.streamPlay).toHaveBeenCalledWith(
      "STREAM",
      expect.objectContaining({ source: "PLAYBACK" }),
    );
  });

  it("chatFromServer の tile なし mirror は全画面表示のみ行い音声再生と次要求をしない", () => {
    quantizeState.stream.CHAT.flag = false;
    const data = {
      video: "data:image/jpeg;base64,full",
      sampleRate: 132000,
      glitch: false,
      bufferSize: 8192,
      source: "CHAT",
      mirror: true,
    };

    fire("chatFromServer", data);

    expect(mocks.showImage).toHaveBeenCalledWith(data.video);
    expect(mocks.streamPlay).not.toHaveBeenCalled();
    expect(mocks.playAudioStream).not.toHaveBeenCalled();
    expect(mocks.streamReq).not.toHaveBeenCalled();
    expect(mocks.chatReq).not.toHaveBeenCalled();
    expect(mocks.drawTile).not.toHaveBeenCalled();
  });

  it("streamFromServer の tile なし mirror は全画面表示のみ行い音声再生と次要求をしない", () => {
    const data = {
      source: "PLAYBACK",
      video: "data:image/jpeg;base64,full",
      sampleRate: 132000,
      glitch: false,
      bufferSize: 8192,
      mirror: true,
    };

    fire("streamFromServer", data);

    expect(mocks.showImage).toHaveBeenCalledWith(data.video);
    expect(mocks.streamPlay).not.toHaveBeenCalled();
    expect(mocks.playAudioStream).not.toHaveBeenCalled();
    expect(mocks.streamReq).not.toHaveBeenCalled();
    expect(mocks.drawTile).not.toHaveBeenCalled();
    expect(streamFlagState.PLAYBACK).toBe(false);
  });

  it("videoChatRequestFromServer は handleVideoChatRequest を呼ぶ", () => {
    const data = { sessionId: "s1", length: 400 };

    fire("videoChatRequestFromServer", data);

    expect(mocks.handleVideoChatRequest).toHaveBeenCalledWith(data);
  });

  it("videoChatMirrorFromServer は handleVideoChatMirror を呼ぶ", () => {
    const data = {
      sessionId: "s1",
      clip: {
        container: "webm",
        mimeType: "video/webm",
        blob: new ArrayBuffer(4),
      },
      tile: true,
      key: "VIDEOCHAT",
      position: { top: 0, left: 0, width: 10, height: 10 },
    };

    fire("videoChatMirrorFromServer", data);

    expect(mocks.handleVideoChatMirror).toHaveBeenCalledWith(data);
  });

  it("videoChatStopFromServer と stopFromServer は VIDEOCHAT を停止する", () => {
    fire("videoChatStopFromServer");
    expect(mocks.stopVideoChat).toHaveBeenCalledTimes(1);

    fire("stopFromServer", { fadeOutVal: 0 });
    expect(mocks.stopVideoChat).toHaveBeenCalledTimes(2);
    expect(mocks.stopVideoRecord).toHaveBeenCalledTimes(1);
    expect(mocks.stopVideoPlayback).toHaveBeenCalledTimes(1);
    expect(mocks.stopCmd).toHaveBeenCalledWith(0);
  });

  it("VIDEORECORD / VIDEOPLAYBACK 系イベントを各ハンドラへ渡す", () => {
    const recordRequest = {
      sessionId: "rec-1",
      totalChunks: 10,
      minMs: 100,
      maxMs: 1500,
    };
    fire("videoRecordRequestFromServer", recordRequest);
    expect(mocks.handleVideoRecordRequest).toHaveBeenCalledWith(recordRequest);

    fire("videoRecordStopFromServer");
    expect(mocks.stopVideoRecord).toHaveBeenCalledTimes(1);

    const playback = {
      playbackId: "play-1",
      chunkId: "chunk-1",
      clip: {
        id: "chunk-1",
        container: "webm",
        mimeType: "video/webm",
        blob: new ArrayBuffer(4),
        from: "c1",
        createdAt: 1,
        durationMs: 500,
      },
      sampleRate: 44100,
    };
    fire("videoPlaybackFromServer", playback);
    expect(mocks.handleVideoPlayback).toHaveBeenCalledWith(playback);

    fire("videoPlaybackMirrorFromServer", playback);
    expect(mocks.handleVideoPlaybackMirror).toHaveBeenCalledWith(playback);

    fire("videoPlaybackStopFromServer", {});
    expect(mocks.stopVideoPlayback).toHaveBeenCalledWith(undefined);

    fire("videoPlaybackStopFromServer", { playbackId: "play-1" });
    expect(mocks.stopVideoPlayback).toHaveBeenLastCalledWith("play-1");
  });
});
