import * as faceapi from "face-api.js";
import { canvasElement } from "../canvasEvent/canvasElement";
import { socketState } from "../state";
import {
  pickPrimaryFace,
  selectExpression,
} from "./faceSelection";

const MODEL_URL = "/models";
// 顔の向きの許容範囲。鼻先が顔の中心からこの割合以内なら「正面に近い」とみなす（正面±40%）。
const FRONTAL_RATIO = 0.4;

// 正面判定がこの時間（ms）以上継続したら「正面に入った」と確定する。
// 実際の確定は次の検出サイクル（推論・描画時間 + DETECT_INTERVAL_MS 後）で行われる。
const FRONTAL_CONFIRM_MS = 200;

// 検出ループの間隔。短いほど顔認識の反応は速いが、TF.js/WebGL 推論が頻繁に走り
// メインスレッド/GPU を専有するため、同居する描画・消去ペイント等が遅れる。
// /1,/2 端末の表示終了の即時性を上げるため間引いている（以前は 100ms → 250ms）。
const DETECT_INTERVAL_MS = 300;

let overlayCanvas: HTMLCanvasElement | null = null;
let active = false;
let modelsLoaded = false;
let wasFrontal = false;
// 正面と判定され始めた時刻。正面が継続確認されるまで保持する。
let frontalSince: number | null = null;

// 顔認識が成立した瞬間に、カメラ映像を1フレームだけ静止画としてキャプチャし、
// 全画面に1秒間だけ表示するためのオーバーレイ。
let snapshotOverlay: HTMLCanvasElement | null = null;
let snapshotTimer: ReturnType<typeof setTimeout> | null = null;

// キャプチャした1フレームを表示し続ける時間。
const SNAPSHOT_DURATION_MS = 1000;

// 顔認識成立の瞬間のカメラ映像を1フレームだけ取り込み、1秒間だけ全画面表示する。
// drawImage を一度だけ行うため、表示されるのは更新されない静止画（=1フレーム）。
function showCapturedFrame(): void {
  const video = canvasElement.video;
  if (video.readyState < 2 || video.videoWidth === 0) return;

  if (!snapshotOverlay) {
    snapshotOverlay = document.createElement("canvas");
    snapshotOverlay.id = "faceSnapshot";
    snapshotOverlay.style.cssText =
      "position:fixed;inset:0;z-index:9998;pointer-events:none;background:#000;";
    document.body.appendChild(snapshotOverlay);
  }

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const cw = window.innerWidth;
  const ch = window.innerHeight;
  snapshotOverlay.width = cw;
  snapshotOverlay.height = ch;

  const ctx = snapshotOverlay.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, cw, ch);

  // アスペクト比を保って画面に収める（contain）。
  const scale = Math.min(cw / vw, ch / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  ctx.drawImage(video, (cw - dw) / 2, (ch - dh) / 2, dw, dh);

  snapshotOverlay.style.display = "block";

  if (snapshotTimer !== null) clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    if (snapshotOverlay) snapshotOverlay.style.display = "none";
    snapshotTimer = null;
  }, SNAPSHOT_DURATION_MS);
}

function hideCapturedFrame(): void {
  if (snapshotTimer !== null) {
    clearTimeout(snapshotTimer);
    snapshotTimer = null;
  }
  if (snapshotOverlay) {
    snapshotOverlay.style.display = "none";
  }
}

// faceDetectScenario 実行中〜終了後の一定時間は、この時刻まで顔認識自体を停止する。
// サーバーの faceDetectBlockFromServer 通知で設定される。
let faceDetectBlockedUntil = 0;

// faceDetectScenario 実行に伴い、durationMs ミリ秒だけ顔認識をブロックする。
export function blockFaceDetection(durationMs: number): void {
  faceDetectBlockedUntil = Date.now() + durationMs;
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

  active = true;
  detectLoop();
}

// 正面確認の状態だけを破棄する。検出ループ自体は止めない。
// WebSocket 再接続時に呼び、切断中に取りこぼした認識イベントを再送できるようにする。
export function resetFaceDetectionTracking(): void {
  wasFrontal = false;
  frontalSince = null;
}

export function stopFaceDetection(): void {
  active = false;
  resetFaceDetectionTracking();
  hideCapturedFrame();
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
    // 失敗をまたいで「正面が継続した」と誤確定しないよう、確認開始時刻は破棄する。
    frontalSince = null;
    console.error("[faceApi] detect loop failed:", error);
  } finally {
    // stopFaceDetection() 後に余分なタイマーを残さない。
    if (active) {
      setTimeout(() => detectLoop(), DETECT_INTERVAL_MS);
    }
  }
}

// 1周期分の検出・描画・判定。例外は detectLoop 側で処理する。
async function detectOnce(canvas: HTMLCanvasElement): Promise<void> {
  // faceDetectScenario 実行中〜終了後の一定時間は顔認識をブロックする。
  // 認識処理（detectAllFaces）も emit も行わず、次のループまで待つ。
  if (Date.now() < faceDetectBlockedUntil) {
    const ctx = canvas.getContext("2d");
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    wasFrontal = false;
    frontalSince = null;
    return;
  }

  const video = canvasElement.video;

  if (video.readyState >= 2 && video.videoWidth > 0) {
    const displaySize = { width: window.innerWidth, height: window.innerHeight };

    faceapi.matchDimensions(canvas, displaySize);

    const detections = await faceapi
      .detectAllFaces(video, new faceapi.TinyFaceDetectorOptions())
      .withFaceLandmarks(true)
      .withFaceExpressions();

    const resized = faceapi.resizeResults(detections, displaySize);

    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const primary = pickPrimaryFace(resized);
    if (primary) {
      faceapi.draw.drawFaceLandmarks(canvas, resized);
      const { x, width, height } = primary.detection.box;

      // 68点ランドマークから顔の向きを推定する。
      // 左右の顎輪郭の中点（顔の中心）に対する鼻先の水平オフセットを、
      // 顔の半幅で正規化した値で正面度を測る（中央=0、真横=±1）。
      const positions = primary.landmarks.positions;
      const leftJaw = positions[0];
      const rightJaw = positions[16];
      const noseTip = positions[30];
      const faceCenterX = (leftJaw.x + rightJaw.x) / 2;
      const halfFaceWidth = (rightJaw.x - leftJaw.x) / 2;
      const frontalOffset =
        halfFaceWidth > 0 ? (noseTip.x - faceCenterX) / halfFaceWidth : 1;

      if (Math.abs(frontalOffset) <= FRONTAL_RATIO) {
        if (!wasFrontal) {
          if (frontalSince === null) {
            // 正面に入った。FRONTAL_CONFIRM_MS 後も正面なら認識成立とする。
            frontalSince = Date.now();
          } else if (Date.now() - frontalSince >= FRONTAL_CONFIRM_MS) {
            // 正面が FRONTAL_CONFIRM_MS 以上継続したので、認識成立のタイミングで
            // 主顔の表情（確信度を考慮）により分岐する。
            const expression = selectExpression(
              primary.expressions.asSortedArray(),
            );

            // switch (expression) {
            //   // 特に感情のない表情（無表情）のときだけ、既存の処理を実行する。
            //   case "neutral": {
                socketState.socket?.emit("faceDetectFromClient", {
                  x,
                  width,
                  height,
                  expression,
                });
                // 顔認識成立の瞬間に、カメラ映像を1フレームだけ1秒間表示する。
                // showCapturedFrame();
                // 正面継続中の再送を抑止する。
                wasFrontal = true;
                // break;
            //   }

            //   // 感情のある表情は分岐経路のみ用意し、現時点では何もしない。
            //   // ここに処理を追加する場合は、正面継続中に再評価するか
            //   // （wasFrontal を true にしない）を併せて決めること。
            //   case "happy":
            //     console.log("happy expression detected");
            //     break;
            //   case "sad":
            //     console.log("sad expression detected");
            //     break;
            //   case "angry":
            //     console.log("angry expression detected");
            //     break;
            //   case "fearful":
            //     console.log("fearful expression detected");
            //     break;
            //   case "disgusted":
            //     console.log("disgusted expression detected");
            //     break;
            //   case "surprised":
            //     console.log("surprised expression detected");
            //     break;
            // }
          }
        }
      } else {
        wasFrontal = false;
        frontalSince = null;
      }
    } else {
      wasFrontal = false;
      frontalSince = null;
    }
  }
}
