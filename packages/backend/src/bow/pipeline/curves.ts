import { cumulativeArc, interpArray, linspace, roundHalfEven } from "./math";

export interface Polyline {
  x: Float64Array;
  y: Float64Array;
}

/**
 * Centripetal-free Catmull-Rom spline through control points with reflected ghost points at both
 * ends, sampled at roughly `step` px spacing. Same evaluation as the Python `catmull_rom`.
 */
export function catmullRom2D(ctrl: readonly (readonly [number, number])[], step: number): Polyline {
  const m = ctrl.length;
  const px: number[] = [];
  const py: number[] = [];
  px.push(2 * ctrl[0][0] - ctrl[1][0]);
  py.push(2 * ctrl[0][1] - ctrl[1][1]);
  for (let i = 0; i < m; i++) {
    px.push(ctrl[i][0]);
    py.push(ctrl[i][1]);
  }
  px.push(2 * ctrl[m - 1][0] - ctrl[m - 2][0]);
  py.push(2 * ctrl[m - 1][1] - ctrl[m - 2][1]);

  const outX: number[] = [];
  const outY: number[] = [];
  for (let i = 0; i < px.length - 3; i++) {
    const p0x = px[i], p0y = py[i];
    const p1x = px[i + 1], p1y = py[i + 1];
    const p2x = px[i + 2], p2y = py[i + 2];
    const p3x = px[i + 3], p3y = py[i + 3];
    const segLen = Math.hypot(p2x - p1x, p2y - p1y);
    const n = Math.max(2, roundHalfEven(segLen / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      outX.push(0.5 * (2 * p1x + (p2x - p0x) * t + (2 * p0x - 5 * p1x + 4 * p2x - p3x) * t2 + (-p0x + 3 * p1x - 3 * p2x + p3x) * t3));
      outY.push(0.5 * (2 * p1y + (p2y - p0y) * t + (2 * p0y - 5 * p1y + 4 * p2y - p3y) * t2 + (-p0y + 3 * p1y - 3 * p2y + p3y) * t3));
    }
  }
  // p[-2] -> last genuine control point
  outX.push(px[px.length - 2]);
  outY.push(py[py.length - 2]);
  return { x: Float64Array.from(outX), y: Float64Array.from(outY) };
}

/** Resample a polyline to n equally spaced (by arc length) points. */
export function resamplePolyline(p: Polyline, n: number): Polyline {
  const s = cumulativeArc(p.x, p.y);
  const total = s[s.length - 1];
  const t = linspace(0, total, n);
  return { x: interpArray(t, s, p.x), y: interpArray(t, s, p.y) };
}
