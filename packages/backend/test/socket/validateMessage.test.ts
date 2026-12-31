import { describe, expect, test } from "vitest";
import {
  isAllowedSource,
  isChatData,
  isConnectData,
  isFaceDetectData,
  isFaceDetectStatusData,
  isGainData,
  isIceCandidate,
  isMediaUploadData,
  isRelayRegisterData,
  isResizeData,
  isSdpDescription,
  isStreamReqData,
  isVideoChatTab5UploadData,
  isVideoChatUploadData,
  isVideoPlaybackEndData,
  isVideoRecordDoneData,
  isVideoRecordUploadData,
  isWholeData,
  isWorkletData,
} from "../../src/socket/validateMessage";
import { MAX_VIDEO_RECORD_CHUNK_BYTES } from "../../src/redis/videoRecordRedis";

const audio = new ArrayBuffer(8192);

describe("validateMessage", () => {
  test("許可された stream source だけを受け付ける", () => {
    expect(isAllowedSource("CHAT")).toBe(true);
    expect(isAllowedSource("PLAYBACK")).toBe(true);
    expect(isAllowedSource("UNKNOWN")).toBe(false);
    expect(isAllowedSource("")).toBe(false);
    expect(isAllowedSource(123)).toBe(false);
  });

  test("connectFromClient の必須項目と torchSupported を検証する", () => {
    expect(
      isConnectData({
        urlPathName: "/1",
        width: 100,
        height: 200,
        isMobile: false,
        torchSupported: true,
      }),
    ).toBe(true);
    expect(
      isConnectData({ urlPathName: "/1", torchSupported: false }),
    ).toBe(true);
    expect(isConnectData({ width: 100 })).toBe(false);
    expect(isConnectData({ urlPathName: "/1", width: "100" })).toBe(false);
    expect(
      isConnectData({ urlPathName: "/1", torchSupported: "true" }),
    ).toBe(false);
    expect(
      isConnectData({ urlPathName: "/tab5", clientType: "tab5" }),
    ).toBe(true);
    expect(
      isConnectData({ urlPathName: "/tab5", clientType: "other" }),
    ).toBe(false);
  });

  test("chatFromClient の audio / source を検証する", () => {
    expect(
      isChatData({
        source: "CHAT",
        audio,
        video: "",
        bufferSize: 8192,
      }),
    ).toBe(true);
    expect(
      isChatData({
        source: "UNKNOWN",
        audio,
        video: "",
        bufferSize: 8192,
      }),
    ).toBe(false);
    expect(
      isChatData({
        source: "CHAT",
        audio: "not-buffer",
        video: "",
        bufferSize: 8192,
      }),
    ).toBe(false);
  });

  test("workletBufferFromClient の bufferSize を検証する", () => {
    expect(
      isWorkletData({
        source: "CHAT",
        audio,
        video: "",
        bufferSize: 8192,
      }),
    ).toBe(true);
    expect(
      isWorkletData({
        source: "CHAT",
        audio,
        video: "",
        bufferSize: 0,
      }),
    ).toBe(false);
    expect(
      isWorkletData({
        source: "CHAT",
        audio,
        video: "",
        bufferSize: 8192,
        index: 1,
      }),
    ).toBe(true);
  });

  test("videoRecordFromClient のセッション・seq・長さ・コンテナ・サイズを検証する", () => {
    const valid = {
      sessionId: "s1",
      seq: 0,
      durationMs: 500,
      container: "webm",
      mimeType: "video/webm",
      blob: new ArrayBuffer(8),
    };
    expect(isVideoRecordUploadData(valid)).toBe(true);
    expect(isVideoRecordUploadData({ ...valid, container: "ogg" })).toBe(true);
    expect(isVideoRecordUploadData({ ...valid, seq: 9 })).toBe(true);
    expect(isVideoRecordUploadData({ ...valid, seq: -1 })).toBe(false);
    expect(isVideoRecordUploadData({ ...valid, seq: 1.5 })).toBe(false);
    expect(isVideoRecordUploadData({ ...valid, seq: "0" })).toBe(false);
    expect(isVideoRecordUploadData({ ...valid, durationMs: 99 })).toBe(false);
    expect(isVideoRecordUploadData({ ...valid, durationMs: 1501 })).toBe(false);
    expect(isVideoRecordUploadData({ ...valid, durationMs: 1500 })).toBe(true);
    expect(isVideoRecordUploadData({ ...valid, durationMs: 100 })).toBe(true);
    expect(isVideoRecordUploadData({ ...valid, container: "mp4" })).toBe(false);
    expect(isVideoRecordUploadData({ ...valid, mimeType: "" })).toBe(false);
    expect(
      isVideoRecordUploadData({ ...valid, blob: new ArrayBuffer(0) }),
    ).toBe(false);
    expect(
      isVideoRecordUploadData({
        ...valid,
        blob: new ArrayBuffer(MAX_VIDEO_RECORD_CHUNK_BYTES + 1),
      }),
    ).toBe(false);
    expect(isVideoRecordUploadData({ ...valid, sessionId: "" })).toBe(false);
    expect(isVideoRecordUploadData(null)).toBe(false);
  });

  test("videoRecordDoneFromClient / videoPlaybackEndFromClient を検証する", () => {
    expect(
      isVideoRecordDoneData({ sessionId: "s1", reason: "completed" }),
    ).toBe(true);
    expect(isVideoRecordDoneData({ sessionId: "s1", reason: "error" })).toBe(
      true,
    );
    expect(isVideoRecordDoneData({ sessionId: "s1", reason: "other" })).toBe(
      false,
    );
    expect(isVideoRecordDoneData({ sessionId: "", reason: "completed" })).toBe(
      false,
    );

    expect(
      isVideoPlaybackEndData({
        playbackId: "p1",
        chunkId: "c1",
        reason: "ended",
      }),
    ).toBe(true);
    expect(
      isVideoPlaybackEndData({
        playbackId: "p1",
        chunkId: "c1",
        reason: "error",
      }),
    ).toBe(true);
    expect(
      isVideoPlaybackEndData({
        playbackId: "p1",
        chunkId: "c1",
        reason: "stopped",
      }),
    ).toBe(false);
    expect(
      isVideoPlaybackEndData({ playbackId: "", chunkId: "c1", reason: "ended" }),
    ).toBe(false);
    expect(
      isVideoPlaybackEndData({ playbackId: "p1", chunkId: "", reason: "ended" }),
    ).toBe(false);
  });

  test("その他のペイロードを検証する", () => {
    expect(isStreamReqData({ source: "PLAYBACK", index: 1 })).toBe(true);
    expect(isStreamReqData({ source: "UNKNOWN" })).toBe(false);
    expect(isResizeData({ width: 100, height: 200 })).toBe(true);
    expect(isResizeData({ width: "100" })).toBe(false);
    expect(isGainData({ MASTER: 1, CHAT: 0.5 })).toBe(true);
    expect(isGainData({ MASTER: 0, GLITCH: 2 })).toBe(true);
    expect(isGainData({ MASTER: "1" })).toBe(false);
    expect(isGainData({ MASTER: 3 })).toBe(false);
    expect(isGainData({ MASTER: -0.1 })).toBe(false);
    expect(isGainData({ UNKNOWN: 1 })).toBe(false);
    expect(
      isMediaUploadData({
        container: "webm",
        mimeType: "video/webm",
        blob: audio,
      }),
    ).toBe(true);
    expect(
      isVideoChatUploadData({
        sessionId: "session-1",
        container: "webm",
        mimeType: "video/webm",
        blob: audio,
      }),
    ).toBe(true);
    expect(
      isVideoChatUploadData({
        sessionId: "session-1",
        container: "mp4",
        mimeType: "video/mp4",
        blob: audio,
      }),
    ).toBe(false);
    expect(
      isVideoChatUploadData({
        sessionId: "",
        container: "webm",
        mimeType: "video/webm",
        blob: audio,
      }),
    ).toBe(false);
    expect(
      isVideoChatUploadData({
        sessionId: "session-1",
        container: "webm",
        mimeType: "video/webm",
        blob: new ArrayBuffer(0),
      }),
    ).toBe(false);
    expect(
      isVideoChatTab5UploadData({
        sessionId: "session-1",
        length: 500,
        fps: 15,
        frames: audio,
      }),
    ).toBe(true);
    expect(
      isVideoChatTab5UploadData({
        sessionId: "session-1",
        length: 500,
        fps: 15,
        frames: audio,
        audio,
      }),
    ).toBe(true);
    expect(
      isVideoChatTab5UploadData({
        sessionId: "session-1",
        length: 500,
        fps: 15,
        frames: new ArrayBuffer(0),
      }),
    ).toBe(false);
    expect(
      isVideoChatTab5UploadData({
        sessionId: "session-1",
        length: 500,
        fps: 0,
        frames: audio,
      }),
    ).toBe(false);
    expect(
      isVideoChatTab5UploadData({
        sessionId: "",
        length: 500,
        fps: 15,
        frames: audio,
      }),
    ).toBe(false);
    expect(
      isVideoChatTab5UploadData({
        sessionId: "session-1",
        length: 500,
        fps: 15,
        frames: audio,
        audio: "not-arraybuffer",
      }),
    ).toBe(false);
    expect(
      isWholeData({
        audio,
        video: "",
        source: "CHAT",
        bufferSize: 8192,
      }),
    ).toBe(true);
    expect(
      isFaceDetectData({
        x: 1,
        width: 100,
        height: 100,
        expression: "happy",
      }),
    ).toBe(true);
    expect(isFaceDetectStatusData({ detected: true })).toBe(true);
    expect(isFaceDetectStatusData({ detected: false })).toBe(true);
    expect(isFaceDetectStatusData({ detected: "true" })).toBe(false);
    expect(isFaceDetectStatusData({})).toBe(false);
    expect(isFaceDetectStatusData(null)).toBe(false);
    expect(isFaceDetectData({ x: 1 })).toBe(false);
    expect(
      isFaceDetectData({ x: 1, width: 100, height: 100 }),
    ).toBe(false);
    expect(
      isFaceDetectData({
        faces: [
          {
            trackId: 1,
            x: 1,
            y: 2,
            width: 100,
            height: 120,
            expression: "neutral",
            score: 0.9,
          },
          {
            trackId: 2,
            x: 200,
            y: 20,
            width: 90,
            height: 110,
            expression: "happy",
            score: 0.8,
          },
        ],
      }),
    ).toBe(true);
    expect(isFaceDetectData({ faces: [] })).toBe(false);
    expect(
      isFaceDetectData({
        faces: [
          {
            x: 1,
            y: 2,
            width: 0,
            height: 120,
            expression: "neutral",
          },
        ],
      }),
    ).toBe(false);
    expect(
      isFaceDetectData({
        faces: Array.from({ length: 9 }, (_, i) => ({
          trackId: i + 1,
          x: i,
          y: i,
          width: 10,
          height: 10,
          expression: "neutral",
        })),
      }),
    ).toBe(false);
    expect(isFaceDetectData({ faces: "invalid" })).toBe(false);
    expect(isRelayRegisterData({ role: "sender" })).toBe(true);
    expect(isRelayRegisterData({ role: "other" })).toBe(false);
    expect(
      isSdpDescription({ type: "offer", sdp: "v=0" }),
    ).toBe(true);
    expect(isSdpDescription({ sdp: "v=0" })).toBe(false);
    expect(
      isIceCandidate({ candidate: "candidate:1", sdpMid: "0" }),
    ).toBe(true);
    expect(isIceCandidate({ sdpMid: "0" })).toBe(false);
  });
});
