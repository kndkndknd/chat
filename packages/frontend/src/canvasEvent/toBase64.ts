import { canvasElement } from "./canvasElement";

// JPEG 品質。エンコード負荷と転送量を抑えるため既定値(約0.92)より下げる。
const JPEG_QUALITY = 0.65;

// canvas 生成・バッファ確保のコストを避けるため、エンコード用 canvas を再利用する。
let encodeCanvas: HTMLCanvasElement | null = null;
let encodeCtx: CanvasRenderingContext2D | null = null;

export function toBase64(): string {
  const video = canvasElement.video;
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (width === 0 || height === 0) {
    return "";
  }

  if (encodeCanvas === null) {
    encodeCanvas = document.createElement("canvas");
    encodeCtx = encodeCanvas.getContext("2d");
  }
  if (encodeCanvas === null || encodeCtx === null) {
    return "";
  }

  // サイズが変わったときだけバックストアを再確保する。
  if (encodeCanvas.width !== width || encodeCanvas.height !== height) {
    encodeCanvas.width = width;
    encodeCanvas.height = height;
  }

  encodeCtx.drawImage(video, 0, 0, width, height);
  return encodeCanvas.toDataURL("image/jpeg", JPEG_QUALITY);
}
