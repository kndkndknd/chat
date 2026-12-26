import * as faceapi from "face-api.js";
import { canvasElement } from "../canvasEvent/canvasElement";
import { socketState } from "../state";
import {
  createFaceTrackingState,
  takeFaceDetectPayload,
  updateFaceTracks,
  type DetectedFace,
  type FaceDetectPayload,
} from "./tracking";

const MODEL_URL = "/models";

// 検出ループの間隔。短いほど顔認識の反応は速いが、TF.js/WebGL 推論が頻繁に走り
// メインスレッド/GPU を専有するため、同居する WebRTC リレー映像の消去ペイント等が
// 遅れる。/1,/2 端末の表示終了の即時性を上げるため間引いている（旧 100ms）。
const DETECT_INTERVAL_MS = 350;

let overlayCanvas: HTMLCanvasElement | null = null;
let active = false;
let modelsLoaded = false;
let tracking = createFaceTrackingState();

type FaceApiDetection = {
  detection: {
    box: { x: number; y: number; width: number; height: number };
    score?: number;
  };
  expressions?: { asSortedArray?: () => Array<{ expression: string }> };
};

function toDetectedFace(result: FaceApiDetection): DetectedFace {
  const box = result.detection.box;
  const sortedExpressions = result.expressions?.asSortedArray?.() ?? [];
  const expression =
    sortedExpressions.length > 0 ? sortedExpressions[0].expression : "unknown";
  const score =
    typeof result.detection.score === "number" ? result.detection.score : 0;

  return {
    box: {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    },
    expression,
    score,
  };
}

export async function initFaceDetection(): Promise<void> {
  if (active) return;
  if (!modelsLoaded) {
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL),
      faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL),
    ]);
    modelsLoaded = true;
  }

  if (!overlayCanvas) {
    overlayCanvas = document.createElement("canvas");
    overlayCanvas.id = "faceCanvas";
    overlayCanvas.style.cssText =
      "position:absolute;top:0;left:0;z-index:3;pointer-events:none;";
    document.getElementById("wrapper")!.appendChild(overlayCanvas);
  }

  tracking = createFaceTrackingState();
  active = true;
  detectLoop();
}

export function isFaceDetectionActive(): boolean {
  return active;
}

export function stopFaceDetection(): void {
  active = false;
  tracking = createFaceTrackingState();
  if (overlayCanvas) {
    const ctx = overlayCanvas.getContext("2d");
    ctx?.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  }
}

async function detectLoop(): Promise<void> {
  if (!active || !overlayCanvas) return;
  const canvas = overlayCanvas;

  try {
    await detectOnce(canvas);
  } catch (error) {
    // 1回の推論・描画失敗でループを止めない。次周期で再試行する。
    console.error("[faceApi] detect loop failed:", error);
  } finally {
    if (active) {
      setTimeout(() => detectLoop(), DETECT_INTERVAL_MS);
    }
  }
}

async function detectOnce(canvas: HTMLCanvasElement): Promise<void> {
  const video = canvasElement.video;
  if (video.readyState < 2 || video.videoWidth === 0) return;

  const displaySize = { width: window.innerWidth, height: window.innerHeight };
  faceapi.matchDimensions(canvas, displaySize);

  const detections = await faceapi
    .detectAllFaces(video, new faceapi.TinyFaceDetectorOptions())
    .withFaceLandmarks(true)
    .withFaceExpressions();

  const resized = faceapi.resizeResults(detections, displaySize);
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // 検出した顔に68点ランドマークのワイヤフレーム（線+点）を重ねて描画する。
  if (resized.length > 0) {
    faceapi.draw.drawFaceLandmarks(canvas, resized);
  }

  const now = Date.now();
  tracking = updateFaceTracks(tracking, resized.map(toDetectedFace), now);
  const taken = takeFaceDetectPayload(tracking, now);
  tracking = taken.state;
  if (taken.payload) {
    socketState.socket?.emit("faceDetectFromClient", taken.payload);
  }
  // 1周期ごとの顔検出成否（0件なら失敗）。2回連続失敗の判定はバックエンドで行う。
  socketState.socket?.emit("faceDetectStatusFromClient", {
    detected: resized.length > 0,
  });
}

export type { FaceDetectPayload };
