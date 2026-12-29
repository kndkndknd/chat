/**
 * Numeric helpers that mirror the numpy operations used by the original Python pipeline
 * (np.interp, np.gradient, np.convolve edge-padded smoothing, np.median, np.linspace).
 */

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** Python / numpy round(): ties to even. */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

export function linspace(a: number, b: number, n: number): Float64Array {
  const out = new Float64Array(n);
  if (n === 1) {
    out[0] = a;
    return out;
  }
  const step = (b - a) / (n - 1);
  for (let i = 0; i < n; i++) out[i] = a + step * i;
  out[n - 1] = b;
  return out;
}

export function arange(a: number, b: number, step = 1): Float64Array {
  // half-open [a, b) like np.arange
  const n = Math.max(0, Math.ceil((b - a) / step));
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = a + i * step;
  return out;
}

/** np.interp for a scalar x. xp must be increasing. */
export function interpScalar(x: number, xp: ArrayLike<number>, fp: ArrayLike<number>): number {
  const n = xp.length;
  if (n === 0) return NaN;
  if (n === 1) return fp[0];
  if (x <= xp[0]) return fp[0];
  if (x >= xp[n - 1]) return fp[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xp[mid] <= x) lo = mid;
    else hi = mid;
  }
  const x0 = xp[lo];
  const x1 = xp[hi];
  const t = x1 === x0 ? 0 : (x - x0) / (x1 - x0);
  return fp[lo] + t * (fp[hi] - fp[lo]);
}

/** np.interp for an array of x values. */
export function interpArray(xs: ArrayLike<number>, xp: ArrayLike<number>, fp: ArrayLike<number>): Float64Array {
  const n = xs.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = interpScalar(xs[i], xp, fp);
  return out;
}

/** np.gradient(a) for 1-D arrays (edge_order=1). */
export function gradient1(a: ArrayLike<number>): Float64Array {
  const n = a.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  if (n === 1) {
    out[0] = 0;
    return out;
  }
  out[0] = a[1] - a[0];
  out[n - 1] = a[n - 1] - a[n - 2];
  for (let i = 1; i < n - 1; i++) out[i] = 0.5 * (a[i + 1] - a[i - 1]);
  return out;
}

/** np.gradient(arr, axis=1) for a row-major (rows x cols) array. */
export function gradientRows(arr: ArrayLike<number>, rows: number, cols: number): Float64Array {
  const out = new Float64Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const off = r * cols;
    out[off] = arr[off + 1] - arr[off];
    out[off + cols - 1] = arr[off + cols - 1] - arr[off + cols - 2];
    for (let c = 1; c < cols - 1; c++) out[off + c] = 0.5 * (arr[off + c + 1] - arr[off + c - 1]);
  }
  return out;
}

/** Edge-padded moving average, equivalent to np.convolve(np.pad(a,(k//2,k//2),'edge'), ones(k)/k, 'valid'). */
export function smooth1d(a: ArrayLike<number>, k: number): Float64Array {
  const n = a.length;
  if (k <= 1 || n === 0) return Float64Array.from(a as ArrayLike<number>);
  const pad = k >> 1;
  const p = new Float64Array(n + 2 * pad);
  for (let i = 0; i < p.length; i++) {
    const idx = Math.min(n - 1, Math.max(0, i - pad));
    p[i] = a[idx];
  }
  const out = new Float64Array(n);
  const inv = 1 / k;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < k; j++) s += p[i + j];
    out[i] = s * inv;
  }
  return out;
}

/** Edge-padded rolling median (window k), matching np.median on each window. */
export function median1d(a: ArrayLike<number>, k: number): Float64Array {
  const n = a.length;
  if (k <= 1 || n === 0) return Float64Array.from(a as ArrayLike<number>);
  const pad = k >> 1;
  const p = new Float64Array(n + 2 * pad);
  for (let i = 0; i < p.length; i++) {
    const idx = Math.min(n - 1, Math.max(0, i - pad));
    p[i] = a[idx];
  }
  const out = new Float64Array(n);
  const win = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < k; j++) win[j] = p[i + j];
    win.sort();
    out[i] = k % 2 === 1 ? win[k >> 1] : 0.5 * (win[k / 2 - 1] + win[k / 2]);
  }
  return out;
}

/** np.median along a small list. */
export function median(values: ArrayLike<number>): number {
  const n = values.length;
  if (n === 0) return NaN;
  const a = Float64Array.from(values as ArrayLike<number>);
  a.sort();
  return n % 2 === 1 ? a[n >> 1] : 0.5 * (a[n / 2 - 1] + a[n / 2]);
}

/**
 * Fill NaNs by linear interpolation over valid indices, then median filter + moving average.
 * Equivalent to the Python robust_fill(vals, med_k, mean_k).
 */
export function robustFill(vals: ArrayLike<number>, medK: number, meanK: number): Float64Array {
  const n = vals.length;
  const idx = new Float64Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  const validIdx: number[] = [];
  const validVal: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = vals[i];
    if (Number.isFinite(v)) {
      validIdx.push(i);
      validVal.push(v);
    }
  }
  let filled: Float64Array;
  if (validIdx.length === 0) {
    filled = new Float64Array(n).fill(NaN);
  } else {
    filled = interpArray(idx, validIdx, validVal);
  }
  return smooth1d(median1d(filled, medK), meanK);
}

export function cumulativeArc(x: ArrayLike<number>, y: ArrayLike<number>): Float64Array {
  const n = x.length;
  const arc = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    arc[i] = arc[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]);
  }
  return arc;
}

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function srgbTripleToLinear(rgb: readonly [number, number, number]): [number, number, number] {
  return [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])];
}
