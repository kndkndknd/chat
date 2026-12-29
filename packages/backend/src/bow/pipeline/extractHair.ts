/**
 * Horse-hair bundle centerline + width extraction, ported from model/scripts/extract_hair.py.
 * Uses the raw extracted branches to mask out the twigs, then refines a seed centerline against
 * the hair mask (warm > 0.10, outside the branch zone) with 5 robust offset iterations.
 */
import { catmullRom2D, resamplePolyline, type Polyline } from "./curves";
import { bilinearField } from "./extractBranches";
import { cumulativeArc, interpArray, median1d, smooth1d } from "./math";
import type { BranchShape } from "./types";

export const HAIR_CTRL: [number, number][] = [
  [328, 290], [350, 293], [375, 299], [400, 310], [422, 327], [440, 348], [450, 372],
  [453, 398], [447, 424], [432, 448], [410, 470], [382, 492], [352, 516], [326, 544],
  [312, 575], [308, 608], [313, 640], [327, 670], [350, 696], [382, 713], [420, 722],
  [460, 720], [500, 710], [540, 694], [578, 672], [612, 650], [642, 628], [662, 608],
];

const S = 1000;
const N = 900;
const T = 42;
const THR = 0.10;

function buildBranchZone(vertical: BranchShape, horizontal: BranchShape): Float32Array {
  const zone = new Float32Array(S * S);
  for (const b of [vertical, horizontal]) {
    const p = b.poly;
    const w = b.width;
    for (let i = 0; i < p.x.length; i++) {
      const r = w[i] / 2 + 2.0;
      const x0 = Math.max(0, Math.trunc(p.x[i] - r - 1));
      const x1 = Math.min(S, Math.trunc(p.x[i] + r + 2));
      const y0 = Math.max(0, Math.trunc(p.y[i] - r - 1));
      const y1 = Math.min(S, Math.trunc(p.y[i] + r + 2));
      if (x1 <= x0 || y1 <= y0) continue;
      const r2 = r * r;
      for (let yy = y0; yy < y1; yy++) {
        const dy = yy - p.y[i];
        for (let xx = x0; xx < x1; xx++) {
          const dx = xx - p.x[i];
          if (dx * dx + dy * dy <= r2) zone[yy * S + xx] = 1;
        }
      }
    }
  }
  return zone;
}

interface Extent {
  left: Float64Array; // +normal side extent
  right: Float64Array; // -normal side extent
}

function measureExtent(poly: Polyline, warm: Float32Array, zone: Float32Array): Extent {
  const n = poly.x.length;
  const left = new Float64Array(n).fill(NaN);
  const right = new Float64Array(n).fill(NaN);
  const len = 2 * T + 1;
  const vals = new Uint8Array(len);
  const closed = new Uint8Array(len);
  const inb = new Uint8Array(len);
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
      const xs = poly.x[i] + t * nx;
      const ys = poly.y[i] + t * ny;
      vals[k] = bilinearField(warm, S, xs, ys) > THR ? 1 : 0;
      inb[k] = bilinearField(zone, S, xs, ys) > 0.5 ? 1 : 0;
    }
    closed.set(vals);
    for (let k = 2; k < len - 2; k++) {
      if (!vals[k] && (vals[k - 1] || vals[k - 2]) && (vals[k + 1] || vals[k + 2])) closed[k] = 1;
    }
    let c = T;
    if (!closed[c]) {
      let found = -1;
      let bestD = 1e9;
      for (let k = c - 8; k <= c + 8; k++) {
        if (k < 0 || k >= len || !closed[k]) continue;
        const d = Math.abs(k - T);
        if (d < bestD) {
          bestD = d;
          found = k;
        }
      }
      if (found < 0) continue;
      c = found;
    }
    let lft = c;
    let gap = 0;
    while (lft > 0) {
      if (closed[lft - 1] && gap === 0) {
        lft--;
      } else if (gap < 3 && !inb[lft - 1]) {
        lft--;
        gap++;
      } else {
        break;
      }
    }
    gap = 0;
    let rgt = c;
    while (rgt < len - 1) {
      if (closed[rgt + 1] && gap === 0) {
        rgt++;
      } else if (gap < 3 && !inb[rgt + 1]) {
        rgt++;
        gap++;
      } else {
        break;
      }
    }
    if (rgt > lft) {
      left[i] = rgt - c;
      right[i] = c - lft;
    }
  }
  return { left, right };
}

export function extractHair(
  warm: Float32Array,
  rawVertical: BranchShape,
  rawHorizontal: BranchShape,
): BranchShape {
  const zone = buildBranchZone(rawVertical, rawHorizontal);
  let poly = resamplePolyline(catmullRom2D(HAIR_CTRL, 0.5), N);
  const idx = new Float64Array(N);
  for (let i = 0; i < N; i++) idx[i] = i;

  for (let it = 0; it < 5; it++) {
    const { left, right } = measureExtent(poly, warm, zone);
    let validCount = 0;
    const off = new Float64Array(N).fill(NaN);
    for (let i = 0; i < N; i++) {
      const wd = left[i] + right[i];
      if (Number.isFinite(wd) && wd >= 10 && wd <= 56) {
        off[i] = (left[i] - right[i]) / 2;
        validCount++;
      }
    }
    let offF: Float64Array;
    if (validCount > 10) {
      const vi: number[] = [];
      const vv: number[] = [];
      for (let i = 0; i < N; i++) {
        if (Number.isFinite(off[i])) {
          vi.push(i);
          vv.push(off[i]);
        }
      }
      offF = smooth1d(median1d(interpArray(idx, vi, vv), 81), 41);
    } else {
      offF = new Float64Array(N);
    }
    for (let i = 0; i < N; i++) {
      const i0 = Math.max(i - 1, 0);
      const i1 = Math.min(i + 1, N - 1);
      const tx = poly.x[i1] - poly.x[i0];
      const ty = poly.y[i1] - poly.y[i0];
      const tl = Math.hypot(tx, ty) + 1e-9;
      const nx = -ty / tl;
      const ny = tx / tl;
      poly.x[i] += offF[i] * nx;
      poly.y[i] += offF[i] * ny;
    }
    poly = { x: smooth1d(poly.x, 9), y: smooth1d(poly.y, 9) };
  }

  const { left, right } = measureExtent(poly, warm, zone);
  const vi: number[] = [];
  const wd: number[] = [];
  for (let i = 0; i < N; i++) {
    const sum = left[i] + right[i];
    if (Number.isFinite(sum) && sum >= 8 && sum <= 60) {
      vi.push(i);
      wd.push(sum);
    }
  }
  const wMed = vi.length >= 2 ? interpArray(idx, vi, wd) : new Float64Array(N).fill(wd[0] ?? 30);
  const width = smooth1d(median1d(wMed, 61), 31);
  const arc = cumulativeArc(poly.x, poly.y);
  return { poly, width, arc };
}
