/**
 * Deterministic lattice value noise used to roughen the twig surfaces (geometry grain and bark
 * normal maps). Pure functions of their inputs so the generated model stays byte-deterministic.
 */

function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** 2-D value noise in [-1, 1]. */
export function valueNoise2(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const u = fade(x - x0);
  const v = fade(y - y0);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  const val = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  return val * 2 - 1;
}

/** Fractal sum of value noise octaves, normalised to [-1, 1]. */
export function fbm2(x: number, y: number, seed: number, octaves = 2): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2(fx, fy, seed + o * 131);
    norm += amp;
    fx *= 2.03;
    fy *= 2.03;
    amp *= 0.5;
  }
  return sum / norm;
}

/**
 * 2-D value noise that tiles seamlessly along the y axis with an integer `periodY`
 * (used for the circumferential direction of cylindrical bark normal maps).
 */
export function periodicValueNoise2(x: number, y: number, periodY: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const u = fade(x - x0);
  const v = fade(y - y0);
  const ya = ((y0 % periodY) + periodY) % periodY;
  const yb = (ya + 1) % periodY;
  const a = hash2(x0, ya, seed);
  const b = hash2(x0 + 1, ya, seed);
  const c = hash2(x0, yb, seed);
  const d = hash2(x0 + 1, yb, seed);
  const val = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  return val * 2 - 1;
}
