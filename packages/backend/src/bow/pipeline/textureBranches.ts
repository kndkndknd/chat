/**
 * Bark texture generation, ported from model/scripts/texture_branches.py.
 * Cylindrical UV: texture u = along branch, v = around branch (v = 0.5 faces the camera / top).
 * Top-down samples come from the 4000 px photo so the top view matches the photograph.
 * Background / hair contamination is replaced by a per-column median bark colour.
 */
import sharp from "sharp";
import { gradient1, interpScalar, linspace, median, smooth1d } from "./math";
import { periodicValueNoise2 } from "./noise";
import type { BranchShape, TextureResult } from "./types";

const SCALE4 = 4.0;

function bilinearRgb(
  img: Uint8Array,
  W: number,
  H: number,
  x: number,
  y: number,
  out: [number, number, number],
): void {
  let xs = x;
  let ys = y;
  if (xs < 0) xs = 0;
  else if (xs > W - 1.001) xs = W - 1.001;
  if (ys < 0) ys = 0;
  else if (ys > H - 1.001) ys = H - 1.001;
  const x0 = Math.floor(xs);
  const y0 = Math.floor(ys);
  const fx = xs - x0;
  const fy = ys - y0;
  const i00 = (y0 * W + x0) * 3;
  const i10 = i00 + 3;
  const i01 = i00 + W * 3;
  const i11 = i01 + 3;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  const inv = 1 / 255;
  out[0] = (img[i00] * w00 + img[i10] * w10 + img[i01] * w01 + img[i11] * w11) * inv;
  out[1] = (img[i00 + 1] * w00 + img[i10 + 1] * w10 + img[i01 + 1] * w01 + img[i11 + 1] * w11) * inv;
  out[2] = (img[i00 + 2] * w00 + img[i10 + 2] * w10 + img[i01 + 2] * w01 + img[i11 + 2] * w11) * inv;
}

export interface TextureOptions {
  edgeInset?: number;
  lighten: number;
  contrast: number;
  sat: number;
}

export async function makeBranchTexture(
  name: "vertical" | "horizontal",
  shape: BranchShape,
  full: Uint8Array,
  fullW: number,
  fullH: number,
  TW: number,
  TH: number,
  opts: TextureOptions,
): Promise<TextureResult> {
  const edgeInset = opts.edgeInset ?? 0.93;
  const poly = shape.poly;
  const width = shape.width;
  const arc = shape.arc;
  const total = arc[arc.length - 1];

  const px = new Float64Array(TW);
  const py = new Float64Array(TW);
  const ww = new Float64Array(TW);
  for (let i = 0; i < TW; i++) {
    const s = (i / (TW - 1)) * total;
    px[i] = interpScalar(s, arc, poly.x);
    py[i] = interpScalar(s, arc, poly.y);
    ww[i] = interpScalar(s, arc, width);
  }
  const tx = gradient1(px);
  const ty = gradient1(py);
  const nx = new Float64Array(TW);
  const ny = new Float64Array(TW);
  for (let i = 0; i < TW; i++) {
    const tl = Math.sqrt(tx[i] * tx[i] + ty[i] * ty[i]) + 1e-9;
    nx[i] = -ty[i] / tl;
    ny[i] = tx[i] / tl;
  }

  const theta = new Float64Array(TH);
  const cosT = new Float64Array(TH);
  const sinT = new Float64Array(TH);
  const st = new Float64Array(TH);
  const topRow = new Uint8Array(TH);
  for (let j = 0; j < TH; j++) {
    const v = 1.0 - j / (TH - 1);
    theta[j] = (v - 0.5) * 2 * Math.PI;
    cosT[j] = Math.cos(theta[j]);
    sinT[j] = Math.sin(theta[j]);
    const sv = sinT[j];
    st[j] = Math.sign(sv) * Math.min(Math.abs(sv), edgeInset);
    topRow[j] = Math.abs(sv) < 0.55 ? 1 : 0;
  }

  const rgb = new Float64Array(TH * TW * 3);
  const warmArr = new Float64Array(TH * TW);
  const vArr = new Float64Array(TH * TW);
  const tmp: [number, number, number] = [0, 0, 0];
  for (let j = 0; j < TH; j++) {
    const stj = st[j];
    for (let i = 0; i < TW; i++) {
      const t = stj * (ww[i] / 2);
      const xs = (px[i] + nx[i] * t) * SCALE4;
      const ys = (py[i] + ny[i] * t) * SCALE4;
      bilinearRgb(full, fullW, fullH, xs, ys, tmp);
      const o = (j * TW + i) * 3;
      rgb[o] = tmp[0];
      rgb[o + 1] = tmp[1];
      rgb[o + 2] = tmp[2];
      const w = tmp[0] - tmp[2];
      warmArr[j * TW + i] = w;
      vArr[j * TW + i] = Math.max(tmp[0], tmp[1], tmp[2]);
    }
  }

  // ---- clean background / hair contamination ----
  const barkLike = new Uint8Array(TH * TW);
  for (let p = 0; p < TH * TW; p++) {
    barkLike[p] = warmArr[p] > 0.1 && vArr[p] < 0.74 ? 1 : 0;
  }
  const ref = new Float64Array(TW * 3);
  const refOk = new Uint8Array(TW);
  const chVals: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < TW; i++) {
    chVals[0].length = 0;
    chVals[1].length = 0;
    chVals[2].length = 0;
    for (let j = 0; j < TH; j++) {
      const p = j * TW + i;
      if (barkLike[p] && topRow[j]) {
        chVals[0].push(rgb[p * 3]);
        chVals[1].push(rgb[p * 3 + 1]);
        chVals[2].push(rgb[p * 3 + 2]);
      }
    }
    if (chVals[0].length >= 8) {
      ref[i * 3] = median(chVals[0]);
      ref[i * 3 + 1] = median(chVals[1]);
      ref[i * 3 + 2] = median(chVals[2]);
      refOk[i] = 1;
    }
  }
  let anyRef = false;
  for (let i = 0; i < TW; i++) if (refOk[i]) anyRef = true;
  if (anyRef) {
    const okIdx: number[] = [];
    for (let i = 0; i < TW; i++) if (refOk[i]) okIdx.push(i);
    const allIdx = linspace(0, TW - 1, TW);
    for (let ch = 0; ch < 3; ch++) {
      const val: number[] = [];
      for (const i of okIdx) val.push(ref[i * 3 + ch]);
      const filled = new Float64Array(TW);
      for (let i = 0; i < TW; i++) filled[i] = interpScalar(allIdx[i], okIdx, val);
      const sm = smooth1d(filled, 41);
      for (let i = 0; i < TW; i++) ref[i * 3 + ch] = sm[i];
    }
  } else {
    for (let i = 0; i < TW; i++) {
      ref[i * 3] = 0.4;
      ref[i * 3 + 1] = 0.28;
      ref[i * 3 + 2] = 0.15;
    }
  }

  for (let j = 0; j < TH; j++) {
    const stj = st[j];
    const c = cosT[j];
    // edge weight from |sin(theta)|
    const edgeW = Math.min(1, Math.max(0, (Math.abs(stj) - 0.62) / 0.31));
    // ---- inference for the hidden underside (cos(theta) < 0) --------------------------------
    // The photo only shows the upper half of each twig. The lower half reuses the visible bark
    // sampled at the same lateral offset (st = sin(theta), i.e. the photographed bark wrapped
    // around the twig axis), shaded as a plausible albedo: close to the visible brightness at the
    // silhouette and falling to ~0.80 on the paper-contact line, with a mild contact occlusion
    // and a generic bark tint. It is an inference from the visible bark, not photographed data.
    let shade: number;
    let tintW: number;
    if (c >= 0) {
      shade = 1.0 + 0.1 * (1 - c);
      tintW = 0;
    } else {
      const contact = Math.min(1, Math.max(0, (-c - 0.55) / 0.45)); // 0 on the flanks, 1 on the paper line
      shade = (1.08 + 0.28 * c) * (1 - 0.08 * contact * contact);
      tintW = 0.26 * -c;
    }
    const ed = Math.min(1, Math.max(0, (Math.abs(stj) - 0.78) / (edgeInset - 0.78)));
    shade *= 1 - 0.22 * ed * ed;
    const darkW = 1 - tintW;
    for (let i = 0; i < TW; i++) {
      const p = j * TW + i;
      const o = p * 3;
      const w = warmArr[p];
      const v = vArr[p];
      const r = rgb[o];
      const g = rgb[o + 1];
      const b = rgb[o + 2];
      const bad =
        ((!barkLike[p] && (w < 0.075 || v > 0.76)) || v > 0.86 || b > r - 0.02);
      let rr = r;
      let gg = g;
      let bb = b;
      if (bad) {
        rr = ref[i * 3];
        gg = ref[i * 3 + 1];
        bb = ref[i * 3 + 2];
      }
      // blend toward the column reference near silhouette edges / for bright pixels
      const brightW =
        Math.min(1, Math.max(0, (Math.max(rr, gg, bb) - 0.68) / 0.12)) *
        Math.min(1, Math.max(0, (w - 0.05) / 0.1));
      const wref = Math.min(0.92, Math.max(0, 0.85 * edgeW + 0.6 * brightW));
      rr = rr * (1 - wref) + ref[i * 3] * wref;
      gg = gg * (1 - wref) + ref[i * 3 + 1] * wref;
      bb = bb * (1 - wref) + ref[i * 3 + 2] * wref;
      // inferred underside shading + mild bark tint (tintW = 0 on the photographed top face)
      rr = rr * shade * darkW + 0.36 * tintW;
      gg = gg * shade * darkW + 0.25 * tintW;
      bb = bb * shade * darkW + 0.12 * tintW;
      // saturation
      const gray = (rr + gg + bb) / 3;
      rr = gray + (rr - gray) * opts.sat;
      gg = gray + (gg - gray) * opts.sat;
      bb = gray + (bb - gray) * opts.sat;
      rgb[o] = rr;
      rgb[o + 1] = gg;
      rgb[o + 2] = bb;
    }
  }

  if (opts.contrast !== 1.0) {
    let mean = 0;
    for (let q = 0; q < rgb.length; q++) mean += rgb[q];
    mean /= rgb.length;
    for (let q = 0; q < rgb.length; q++) {
      rgb[q] = Math.min(1, Math.max(0, (rgb[q] - mean) * opts.contrast + mean));
    }
  }

  const out = new Uint8Array(TW * TH * 3);
  for (let q = 0; q < out.length; q++) {
    const v = Math.min(1, Math.max(0, rgb[q] * opts.lighten)) * 255 + 0.5;
    out[q] = Math.max(0, Math.min(255, Math.floor(v)));
  }

  const png = await sharp(Buffer.from(out.buffer, out.byteOffset, out.byteLength), {
    raw: { width: TW, height: TH, channels: 3 },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();

  // ---- tangent-space normal map for bark micro-relief ------------------------------------------
  // The geometry already carries coarse ridges and grain; this adds sub-millimetre surface relief in
  // lighting. Height = high-passed bark luminance (cracks/flakes from the photographed bark, wrapped
  // around the branch) + seamless fine value noise. Encoded as an OpenGL-convention (+Y up) normal
  // map. V tiles around the twig, so the grain noise is periodic in the row direction.
  const PHOTO_HEIGHT = 5.2;
  const GRAIN_HEIGHT = 0.42;
  const lum = new Float64Array(TW * TH);
  for (let p = 0; p < TW * TH; p++) {
    lum[p] = (0.299 * out[p * 3] + 0.587 * out[p * 3 + 1] + 0.114 * out[p * 3 + 2]) / 255;
  }
  const hpW = 2;
  const hp = new Float64Array(TW * TH); // high-pass (luminance - local mean)
  for (let j = 0; j < TH; j++) {
    for (let i = 0; i < TW; i++) {
      let sAcc = 0;
      let n = 0;
      for (let dj = -hpW; dj <= hpW; dj++) {
        const jj = (j + dj + TH) % TH;
        for (let di = -hpW; di <= hpW; di++) {
          const ii = Math.min(TW - 1, Math.max(0, i + di));
          sAcc += lum[jj * TW + ii];
          n++;
        }
      }
      hp[j * TW + i] = lum[j * TW + i] - sAcc / n;
    }
  }
  const grainH = new Float64Array(TW * TH);
  const seed = name === "vertical" ? 101 : 211;
  for (let j = 0; j < TH; j++) {
    for (let i = 0; i < TW; i++) {
      // 4 px cells + 2 px cells, isotropic in texture space and periodic in the row direction
      const g1 = periodicValueNoise2((i / 4) * 1, (j / 4), TH / 4, seed);
      const g2 = periodicValueNoise2((i / 2), (j / 2), TH / 2, seed + 7);
      grainH[j * TW + i] = 0.62 * g1 + 0.38 * g2;
    }
  }
  const heightAt = (i: number, j: number): number => {
    const ii = Math.min(TW - 1, Math.max(0, i));
    const jj = ((j % TH) + TH) % TH;
    return PHOTO_HEIGHT * hp[jj * TW + ii] + GRAIN_HEIGHT * grainH[jj * TW + ii];
  };
  const normalRgb = new Uint8Array(TW * TH * 3);
  for (let j = 0; j < TH; j++) {
    for (let i = 0; i < TW; i++) {
      const dhdx = (heightAt(i + 1, j) - heightAt(i - 1, j)) * 0.5;
      const dhdyUp = (heightAt(i, j - 1) - heightAt(i, j + 1)) * 0.5; // image-up derivative (+V, OpenGL)
      let nx = -dhdx;
      let ny = -dhdyUp;
      const nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l;
      ny /= l;
      const o = (j * TW + i) * 3;
      normalRgb[o] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      normalRgb[o + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      normalRgb[o + 2] = Math.max(0, Math.min(255, Math.round(((nz / l) * 0.5 + 0.5) * 255)));
    }
  }
  const normalPng = await sharp(Buffer.from(normalRgb.buffer, normalRgb.byteOffset, normalRgb.byteLength), {
    raw: { width: TW, height: TH, channels: 3 },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();

  return { name: `branch_${name}`, width: TW, height: TH, rgb: out, png, normalPng };
}
