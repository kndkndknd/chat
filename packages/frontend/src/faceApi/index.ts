import * as faceapi from "face-api.js";
import { canvasElement } from "../canvasEvent/canvasElement";
import { socketState } from "../state";
import {
  pickPrimaryFace,
  selectExpression,
  type FaceExpression,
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
// モデルのロードは複数回の init で共有する。
let modelsPromise: Promise<void> | null = null;
// stopFaceDetection() 後にロード待ちの init が検出を開始しないための世代番号。
let sessionId = 0;
let wasFrontal = false;
// 正面と判定され始めた時刻。正面が継続確認されるまで保持する。
let frontalSince: number | null = null;
// 正面から連続で外れた回数。1回の取りこぼしでは wasFrontal を落とさない。
let frontalMisses = 0;

// 顔認識が成立した瞬間に、カメラ映像を1フレームだけ静止画としてキャプチャし、
// 全画面に1秒間だけ表示するためのオーバーレイ。
let snapshotOverlay: HTMLCanvasElement | null = null;
let snapshotTimer: ReturnType<typeof setTimeout> | null = null;

// キャプチャした1フレームを表示し続ける時間。
const SNAPSHOT_DURATION_MS = 1000;

// 顔を見失ってから失敗通知を送り続ける時間。サーバーは連続2回の失敗で
// 停止判定に入り、さらに5秒後に停止するため、その期間を十分にカバーする。
const FAILURE_REPORT_WINDOW_MS = 10 * 1000;

// 最後に顔を検出した時刻。顔を見失ってから一定時間が経ったら、
// 失敗通知を送り続けないようにするために使う。
let lastDetectedAt = 0;

// 顔検出の成功・失敗をサーバーへ通知する。成功は検出ループごとに送り、
// サーバー側で「2回に1回成功していれば継続」を判定できるようにする。
function reportFaceDetection(
  detected: boolean,
  box?: { x: number; width: number; height: number },
  expression?: FaceExpression,
): void {
  const now = Date.now();
  if (detected) {
    lastDetectedAt = now;
  } else if (now - lastDetectedAt > FAILURE_REPORT_WINDOW_MS) {
    return;
  }

  if (detected && box) {
    socketState.socket?.emit("faceDetectFromClient", {
      detected: true,
      ...box,
      expression,
    });
  } else {
    socketState.socket?.emit("faceDetectFromClient", { detected: false });
  }
}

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
  const session = ++sessionId;
  if (!modelsLoaded) {
    if (!modelsPromise) {
      modelsPromise = Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL),
        faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL),
      ])
        .then(() => {
          modelsLoaded = true;
        })
        .catch((error) => {
          modelsPromise = null;
          throw error;
        });
    }
    await modelsPromise;
  }

  // ロード中に stopFaceDetection() された場合は開始しない。
  if (session !== sessionId) return;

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
  frontalMisses = 0;
}

export function stopFaceDetection(): void {
  // ロード待ちの init があっても、この stop より後に検出を開始させない。
  sessionId++;
  active = false;
  lastDetectedAt = 0;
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
  const session = sessionId;

  try {
    await detectOnce(canvas, session);
  } catch (error) {
    // 1回の推論・描画失敗でループを止めない。次周期で再試行する。
    // 失敗をまたいで「正面が継続した」と誤確定しないよう、確認開始時刻は破棄する。
    if (session === sessionId) frontalSince = null;
    console.error("[faceApi] detect loop failed:", error);
  } finally {
    // stopFaceDetection() 後や再 init 後の古いループは次周期を張らない。
    if (active && session === sessionId) {
      setTimeout(() => detectLoop(), DETECT_INTERVAL_MS);
    }
  }
}

// 1周期分の検出・描画・判定。例外は detectLoop 側で処理する。
async function detectOnce(
  canvas: HTMLCanvasElement,
  session: number,
): Promise<void> {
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

    // 推論中に stopFaceDetection() / 再 init された古い周期は、描画も送信もしない。
    if (!active || session !== sessionId) return;

    const resized = faceapi.resizeResults(detections, displaySize);

    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const primary = pickPrimaryFace(resized);
    let detected = false;
    let expression: FaceExpression | undefined;
    let box: { x: number; width: number; height: number } | undefined;

    if (primary) {
      faceapi.draw.drawFaceLandmarks(canvas, resized);
      const { x, width, height } = primary.detection.box;
      box = { x, width, height };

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
        frontalMisses = 0;
        if (!wasFrontal) {
          if (frontalSince === null) {
            // 正面に入った。FRONTAL_CONFIRM_MS 後も正面なら認識成立とする。
            frontalSince = Date.now();
          } else if (Date.now() - frontalSince >= FRONTAL_CONFIRM_MS) {
            // 正面が FRONTAL_CONFIRM_MS 以上継続したので認識成立とする。
            wasFrontal = true;
          }
        }
        if (wasFrontal) {
          detected = true;
          // 表情の分岐はサーバー側で行う。認識成立後は検出ループごとに送る。
          expression = selectExpression(primary.expressions.asSortedArray());
        }
      } else {
        // 1回の取りこぼしでは wasFrontal を落とさない。2回連続で外れたら
        // 認識をやり直す（次に正面へ戻ったとき200msの確認が必要になる）。
        frontalSince = null;
        frontalMisses++;
        if (frontalMisses >= 2) {
          wasFrontal = false;
        }
      }
    } else {
      frontalSince = null;
      frontalMisses++;
      if (frontalMisses >= 2) {
        wasFrontal = false;
      }
    }

    // 成功・失敗の両方を送り、サーバーが「2回に1回成功していれば継続」を
    // 判定できるようにする。失敗通知は顔を見失ってから一定時間だけ送る。
    reportFaceDetection(detected, box, expression);
  }
}
