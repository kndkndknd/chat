/**
 * Final 2-D geometry preparation, ported from model/scripts/prepare_geometry.py:
 *  - robustify branch width profiles (removes hair / shadow contamination)
 *  - extend branch tips to the real photo endpoints
 *  - smooth hair centerline, apply the gentle downward tip bend, recompute arc lengths
 */
import type { Polyline } from "./curves";
import { cumulativeArc, interpArray, linspace, median1d, roundHalfEven, smooth1d } from "./math";
import type { BranchShape, GeometryData } from "./types";

function robustWidth(
  w: Float64Array,
  opts: { medK: number; dev: number; meanK: number; iters: number; cap: number },
): Float64Array {
  const n = w.length;
  const idx = new Float64Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  let cur: Float64Array = Float64Array.from(w);
  for (let i = 0; i < n; i++) cur[i] = Math.min(cur[i], opts.cap);
  for (let it = 0; it < opts.iters; it++) {
    const m = median1d(cur, opts.medK);
    const goodIdx: number[] = [];
    const goodVal: number[] = [];
    for (let i = 0; i < n; i++) {
      if (Math.abs(cur[i] - m[i]) <= opts.dev) {
        goodIdx.push(i);
        goodVal.push(cur[i]);
      }
    }
    const filled = goodIdx.length ? interpArray(idx, goodIdx, goodVal) : cur;
    cur = smooth1d(median1d(filled, 21), opts.meanK);
    for (let i = 0; i < n; i++) cur[i] = Math.min(cur[i], opts.cap);
  }
  return cur;
}

function extendTips(poly: Polyline, width: Float64Array, extraStart: number, extraEnd: number, step = 0.5): BranchShape {
  let px = Array.from(poly.x);
  let py = Array.from(poly.y);
  let w = Array.from(width);

  const extend = (atStart: boolean, amount: number) => {
    if (amount <= 0) return;
    const n = px.length;
    const ai = atStart ? 0 : n - 1;
    const bi = atStart ? Math.min(8, n - 1) : Math.max(n - 9, 0);
    let dx = px[ai] - px[bi];
    let dy = py[ai] - py[bi];
    const dl = Math.hypot(dx, dy) + 1e-9;
    dx /= dl;
    dy /= dl;
    const nadd = Math.round(amount / step);
    const ts = linspace(0, amount, nadd + 1).subarray(1);
    const newX: number[] = [];
    const newY: number[] = [];
    for (let i = 0; i < nadd; i++) {
      newX.push(px[ai] + dx * ts[i]);
      newY.push(py[ai] + dy * ts[i]);
    }
    const taper = linspace(1.0, 0.82, nadd);
    const wEnd = atStart ? w[0] : w[w.length - 1];
    const newW = Array.from(taper, (t) => wEnd * t);
    if (atStart) {
      newX.reverse();
      newY.reverse();
      newW.reverse();
      px = [...newX, ...px];
      py = [...newY, ...py];
      w = [...newW, ...w];
    } else {
      px = [...px, ...newX];
      py = [...py, ...newY];
      w = [...w, ...newW];
    }
  };
  extend(true, extraStart);
  extend(false, extraEnd);
  return resampleShape({ x: Float64Array.from(px), y: Float64Array.from(py) }, Float64Array.from(w), step);
}

function resampleShape(poly: Polyline, width: Float64Array, step: number): BranchShape {
  const s = cumulativeArc(poly.x, poly.y);
  const total = s[s.length - 1];
  const n = roundHalfEven(total / step) + 1;
  const t = linspace(0, total, n);
  return {
    poly: { x: interpArray(t, s, poly.x), y: interpArray(t, s, poly.y) },
    width: interpArray(t, s, width),
    arc: t,
  };
}

export function prepareGeometry(
  rawBranches: { vertical: BranchShape; horizontal: BranchShape },
  rawHair: BranchShape,
): GeometryData {
  const configs = [
    { name: "vertical" as const, extraStart: 9.0, extraEnd: 9.0, medK: 151, dev: 1.1, meanK: 25, iters: 4, cap: 14.5 },
    { name: "horizontal" as const, extraStart: 5.0, extraEnd: 4.0, medK: 121, dev: 1.1, meanK: 25, iters: 4, cap: 12.5 },
  ];
  const result: Partial<GeometryData> = {};
  for (const c of configs) {
    const src = rawBranches[c.name];
    const wr = robustWidth(src.width, { medK: c.medK, dev: c.dev, meanK: c.meanK, iters: c.iters, cap: c.cap });
    result[c.name] = extendTips(src.poly, wr, c.extraStart, c.extraEnd, 0.5);
  }

  // hair: smooth centerline, smooth width, bend the last 7% gently downward (+y in photo coords)
  const hp: Polyline = {
    x: smooth1d(rawHair.poly.x, 31),
    y: smooth1d(rawHair.poly.y, 31),
  };
  const hw = smooth1d(median1d(rawHair.width, 31), 21);
  const arc0 = cumulativeArc(hp.x, hp.y);
  const total0 = arc0[arc0.length - 1];
  for (let i = 0; i < hp.x.length; i++) {
    const tend = Math.min(1, Math.max(0, (arc0[i] - 0.93 * total0) / (0.07 * total0)));
    hp.y[i] += 17.0 * tend * tend;
  }
  const harc = cumulativeArc(hp.x, hp.y);

  return {
    vertical: result.vertical!,
    horizontal: result.horizontal!,
    hair: { poly: hp, width: hw, arc: harc },
  };
}
