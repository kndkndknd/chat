import { describe, expect, test } from "vitest";
import {
  isAllowedSource,
  isChatData,
  isConnectData,
  isFaceDetectData,
  isGainData,
  isIceCandidate,
  isMediaUploadData,
  isResizeData,
  isSdpDescription,
  isSignalingId,
  isStreamReqData,
  isWholeData,
  isWorkletData,
} from "../../src/socket/validateMessage";

const audio = new ArrayBuffer(8192);

describe("validateMessage", () => {
  test("許可された stream source だけを受け付ける", () => {
    expect(isAllowedSource("CHAT")).toBe(true);
    expect(isAllowedSource("PLAYBACK")).toBe(true);
    expect(isAllowedSource("UNKNOWN")).toBe(false);
    expect(isAllowedSource("")).toBe(false);
    expect(isAllowedSource(123)).toBe(false);
  });

  test("connectFromClient の必須項目を検証する", () => {
    expect(
      isConnectData({
        urlPathName: "/1",
        width: 100,
        height: 200,
        isMobile: false,
      }),
    ).toBe(true);
    expect(isConnectData({ width: 100 })).toBe(false);
    expect(isConnectData({ urlPathName: "/1", width: "100" })).toBe(false);
    expect(isConnectData({ urlPathName: "/1", deviceId: "device-1" })).toBe(
      true,
    );
    expect(isConnectData({ urlPathName: "/1", deviceId: "" })).toBe(false);
    expect(isConnectData({ urlPathName: "/1", deviceId: 1 })).toBe(false);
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
      isWholeData({
        audio,
        video: "",
        source: "CHAT",
        bufferSize: 8192,
      }),
    ).toBe(true);
    expect(
      isFaceDetectData({ detected: true, x: 1, width: 100, height: 100 }),
    ).toBe(true);
    expect(
      isFaceDetectData({
        detected: true,
        x: 1,
        width: 100,
        height: 100,
        expression: "neutral",
      }),
    ).toBe(true);
    expect(
      isFaceDetectData({
        detected: true,
        x: 1,
        width: 100,
        height: 100,
        expression: 1,
      }),
    ).toBe(false);
    expect(
      isFaceDetectData({
        detected: true,
        x: 1,
        width: 100,
        height: 100,
        expression: "unknown",
      }),
    ).toBe(false);
    // 成功通知は顔の位置が必須。
    expect(isFaceDetectData({ detected: true, x: 1 })).toBe(false);
    // 失敗通知は位置・表情を持たなくてよい。
    expect(isFaceDetectData({ detected: false })).toBe(true);
    expect(isFaceDetectData({ x: 1, width: 100, height: 100 })).toBe(false);
  });

  test("WebRTC の SDP / ICE candidate / シグナリング ID を検証する", () => {
    expect(isSdpDescription({ type: "offer", sdp: "v=0" })).toBe(true);
    expect(isSdpDescription({ type: "answer", sdp: "v=0" })).toBe(true);
    expect(isSdpDescription({ type: "answer" })).toBe(false);
    expect(isSdpDescription({ type: "pranswer", sdp: "v=0" })).toBe(false);
    expect(isSdpDescription({ type: 1, sdp: "v=0" })).toBe(false);
    expect(isSdpDescription({ type: "offer", sdp: 1 })).toBe(false);
    expect(isSdpDescription({ type: "offer", sdp: "" })).toBe(false);
    expect(isSdpDescription(null)).toBe(false);

    // offerer からの offer / answerer からの answer だけを受け付ける。
    expect(isSdpDescription({ type: "offer", sdp: "v=0" }, "offer")).toBe(true);
    expect(isSdpDescription({ type: "answer", sdp: "v=0" }, "offer")).toBe(false);
    expect(isSdpDescription({ type: "offer", sdp: "v=0" }, "answer")).toBe(false);

    // 上限を超える SDP は拒否する。
    expect(
      isSdpDescription({ type: "offer", sdp: "v".repeat(64 * 1024 + 1) }),
    ).toBe(false);

    expect(
      isIceCandidate({
        candidate: "candidate:1 1 UDP 1 127.0.0.1 9999 typ host",
        sdpMid: "0",
        sdpMLineIndex: 0,
      }),
    ).toBe(true);
    expect(isIceCandidate({ candidate: "" })).toBe(true);
    expect(isIceCandidate({ candidate: 1 })).toBe(false);
    expect(isIceCandidate({ candidate: "x", sdpMid: 1 })).toBe(false);
    expect(isIceCandidate({ candidate: "x", sdpMLineIndex: "0" })).toBe(false);
    expect(isIceCandidate({ candidate: "x", sdpMLineIndex: -1 })).toBe(false);
    expect(isIceCandidate({ candidate: "x", sdpMLineIndex: 1.5 })).toBe(false);
    expect(
      isIceCandidate({ candidate: "x".repeat(2 * 1024 + 1) }),
    ).toBe(false);
    expect(isIceCandidate({ candidate: "x", usernameFragment: 1 })).toBe(false);

    expect(isSignalingId("call-id")).toBe(true);
    expect(isSignalingId("")).toBe(false);
    expect(isSignalingId(1)).toBe(false);
    expect(isSignalingId("x".repeat(129))).toBe(false);
  });
});
