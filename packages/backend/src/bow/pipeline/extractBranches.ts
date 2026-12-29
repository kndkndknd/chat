/**
 * Branch centerline + width extraction, ported from model/scripts/extract_branches.py.
 * Works on the 1000 px analysis image (x right, y down).
 */
import { catmullRom2D, resamplePolyline, type Polyline } from "./curves";
import { cumulativeArc, robustFill, smooth1d } from "./math";
import type { BranchShape } from "./types";

export const VERTICAL_CTRL: [number, number][] = [
  [506.5, 177], [507.5, 195], [510.5, 215], [514.5, 235], [519, 255], [524, 277],
  [529, 300], [534, 325], [539, 355], [543, 385], [546, 415], [548, 445], [548, 475],
  [547, 505], [546, 535], [544, 565], [543, 595], [541, 625], [539, 655], [535, 685],
  [529, 710], [522, 735], [518, 760], [515, 785], [514, 805], [518, 832],
];

export const HORIZONTAL_CTRL: [number, number][] = [
  [288, 296], [300, 293], [315, 290], [330, 287], [345, 284], [360, 281], [375, 278],
  [390, 275], [405, 272], [420, 268], [435, 263], [450, 258], [465, 253], [480, 249],
  [495, 245], [510, 241], [525, 237], [540, 235], [555, 233], [570, 232], [585, 233], [600, 232],
];

/** Bilinear sample of a size x size scalar field (clamped to [0, size - 1.001]). */
export function bilinearField(field: ArrayLike<number>, size: number, x: number, y: number): number {
  let xs = x;
  let ys = y;
  if (xs < 0) xs = 0;
  else if (xs > size - 1.001) xs = size - 1.001;
  if (ys < 0) ys = 0;
  else if (ys > size - 1.001) ys = size - 1.001;
  const x0 = Math.floor(xs);
  const y0 = Math.floor(ys);
  const fx = xs - x0;
  const fy = ys - y0;
  const i = y0 * size + x0;
  return (
    field[i] * (1 - fx) * (1 - fy) +
    field[i + 1] * fx * (1 - fy) +
    field[i + size] * (1 - fx) * fy +
    field[i + size + 1] * fx * fy
  );
}

interface ProfileResult {
  centers: Float64Array;
  widths: Float64Array;
  strength: Float64Array;
}

/**
 * For each centerline sample, scan a normal profile of +/-T px, find runs where warm > thr,
 * keep the longest run touching the center (run length >= 4, midpoint nearest to the centerline)
 * and return its midpoint and run length.
 */
function argRelMax(poly: Polyline, T: number, thr: number, warm: Float32Array, S: number): ProfileResult {
  const n = poly.x.length;
  const centers = new Float64Array(n).fill(NaN);
  const widths = new Float64Array(n).fill(NaN);
  const strength = new Float64Array(n).fill(NaN);
  const len = 2 * T + 1;
  const w = new Float64Array(len);
  for (let i = 0; i < n; i++) {
    let dx: number;
    let dy: number;
    if (i === 0) {
      dx = poly.x[1] - poly.x[0];
      dy = poly.y[1] - poly.y[0];
    } else if (i === n - 1) {
      dx = poly.x[n - 1] - poly.x[n - 2];
      dy = poly.y[n - 1] - poly.y[n - 2];
    } else {
      dx = poly.x[i + 1] - poly.x[i - 1];
      dy = poly.y[i + 1] - poly.y[i - 1];
    }
    const l = Math.hypot(dx, dy) + 1e-9;
    const nx = -dy / l;
    const ny = dx / l;
    for (let k = 0; k < len; k++) {
      const t = k - T;
      w[k] = bilinearField(warm, S, poly.x[i] + t * nx, poly.y[i] + t * ny);
    }
    let bestA = -1;
    let bestB = -1;
    let bestMid = 0;
    let bestD = 1e9;
    let k = 0;
    while (k < len) {
      if (w[k] > thr) {
        const a = k;
        while (k + 1 < len && w[k + 1] > thr) k++;
        const b = k;
        if (b - a + 1 >= 4) {
          const mid = 0.5 * ((a - T) + (b - T));
          const dd = Math.abs(mid);
          if (dd < bestD) {
            bestD = dd;
            bestA = a;
            bestB = b;
            bestMid = mid;
          }
        }
      }
      k++;
    }
    if (bestA < 0 || bestD > T * 0.6) continue;
    centers[i] = bestMid;
    widths[i] = bestB - bestA + 1;
    let acc = 0;
    for (let q = bestA; q <= bestB; q++) acc += w[q];
    strength[i] = acc / (bestB - bestA + 1);
  }
  return { centers, widths, strength };
}

function refineBranch(
  ctrl: readonly (readonly [number, number])[],
  opts: { T: number; thr: number; n: number; iters?: number; smoothK?: number },
  warm: Float32Array,
  S: number,
): BranchShape {
  const iters = opts.iters ?? 4;
  const smoothK = opts.smoothK ?? 15;
  const thr = opts.thr;
  const n = opts.n;
  let T = opts.T;
  let poly = resamplePolyline(catmullRom2D(ctrl, 0.5), n);

  for (let it = 0; it < iters; it++) {
    const { centers } = argRelMax(poly, T, thr, warm, S);
    let validCount = 0;
    for (let i = 0; i < n; i++) if (Number.isFinite(centers[i])) validCount++;
    const off = validCount > 10 ? robustFill(centers, 51, smoothK) : new Float64Array(n);
    // Move sequentially in place, like the Python loop.
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(i - 1, 0);
      const i1 = Math.min(i + 1, n - 1);
      const tx = poly.x[i1] - poly.x[i0];
      const ty = poly.y[i1] - poly.y[i0];
      const tl = Math.hypot(tx, ty) + 1e-9;
      const nx = -ty / tl;
      const ny = tx / tl;
      poly.x[i] += off[i] * nx;
      poly.y[i] += off[i] * ny;
    }
    poly = { x: smooth1d(poly.x, 9), y: smooth1d(poly.y, 9) };
    T = Math.max(8, T - 2);
  }

  // final measurement
  const m1 = argRelMax(poly, T + 2, thr, warm, S);
  const cF = robustFill(m1.centers, 61, 25);
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(i - 1, 0);
    const i1 = Math.min(i + 1, n - 1);
    const tx = poly.x[i1] - poly.x[i0];
    const ty = poly.y[i1] - poly.y[i0];
    const tl = Math.hypot(tx, ty) + 1e-9;
    const nx = -ty / tl;
    const ny = tx / tl;
    poly.x[i] += cF[i] * nx;
    poly.y[i] += cF[i] * ny;
  }
  poly = { x: smooth1d(poly.x, 9), y: smooth1d(poly.y, 9) };

  const m2 = argRelMax(poly, 18, thr, warm, S);
  const width = robustFill(m2.widths, 61, 25);
  const arc = cumulativeArc(poly.x, poly.y);
  return { poly, width, arc };
}

export interface BranchExtraction {
  vertical: BranchShape;
  horizontal: BranchShape;
}

export function extractBranches(warm: Float32Array, S = 1000): BranchExtraction {
  const vertical = refineBranch(VERTICAL_CTRL, { T: 16, thr: 0.11, n: 700 }, warm, S);
  const horizontal = refineBranch(HORIZONTAL_CTRL, { T: 14, thr: 0.11, n: 500 }, warm, S);
  return { vertical, horizontal };
}
