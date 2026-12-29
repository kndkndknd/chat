/**
 * Horse-hair ribbon mesh builder, ported from build_model.py (build_hair).
 *
 * 1500 main strands x 56 samples as camera-facing (flat-lying) ribbons with per-vertex linear
 * colours, plus 12 hand-placed flyaways read from the photo and 34 procedurally generated ones.
 * The Blender version used numpy's default_rng(seed); here a seeded mulberry32 RNG supplies the
 * same parameter distributions, so the strand-level randomness differs but the look is equivalent.
 */
import { SCALE, toWorldX, toWorldY } from "./coords";
import { catmullRom2D } from "./curves";
import {
  clamp,
  cumulativeArc,
  gradient1,
  gradientRows,
  interpArray,
  interpScalar,
  linspace,
  smoothstep,
  srgbToLinear,
} from "./math";
import { computeSmoothNormals } from "./meshUtils";
import { Rng } from "./rng";
import type { BranchShape, GeometryData, MeshData } from "./types";

export const HAIR_SEED = 20241221;
export const MAIN_STRANDS = 1500;
export const SAMPLES_PER_STRAND = 56;
export const FLYAWAYS_MANUAL = 12;
export const FLYAWAYS_PROCEDURAL = 34;

/** Flyaway control points read from photo 93203137 (1000px coords). */
export const FLY_CTRL: [number, number][][] = [
  [[336, 283], [319, 269], [308, 251], [313, 236], [332, 228], [355, 231], [372, 243], [378, 259]],
  [[446, 414], [470, 436], [480, 466], [474, 496], [452, 520], [420, 535], [388, 532], [366, 516]],
  [[452, 396], [482, 418], [496, 452], [492, 494], [470, 532], [432, 560], [390, 570], [355, 558], [338, 540]],
  [[318, 596], [282, 558], [242, 552], [202, 576], [170, 622], [150, 682], [148, 748], [168, 812], [210, 860], [262, 900], [310, 930], [345, 952]],
  [[306, 620], [262, 610], [216, 628], [182, 668], [160, 720], [152, 770]],
  [[388, 726], [396, 762], [416, 792], [448, 812], [482, 822]],
  [[600, 662], [634, 684], [674, 690], [710, 670], [734, 634], [740, 592], [722, 556]],
  [[646, 628], [682, 640], [718, 628], [742, 598], [750, 562], [738, 532]],
  [[654, 606], [684, 592], [712, 570], [730, 540], [736, 514]],
  [[565, 690], [598, 708], [640, 712], [676, 700], [704, 676], [718, 644]],
  [[560, 232], [590, 224], [618, 226], [644, 240], [660, 258]],
  [[352, 287], [372, 270], [398, 262], [430, 262], [455, 255]],
];

interface NearestResult {
  d: Float64Array;
  rr: Float64Array;
}

function nearestBranchWorld(Xq: Float64Array, Yq: Float64Array, shape: BranchShape, stride = 6): NearestResult {
  const px = shape.poly.x;
  const py = shape.poly.y;
  const w = shape.width;
  const bx: number[] = [];
  const by: number[] = [];
  const br: number[] = [];
  for (let i = 0; i < px.length; i += stride) {
    bx.push(toWorldX(px[i]));
    by.push(toWorldY(py[i]));
    br.push((w[i] / 2) * SCALE);
  }
  const nq = Xq.length;
  const d = new Float64Array(nq);
  const rr = new Float64Array(nq);
  const bxArr = Float64Array.from(bx);
  const byArr = Float64Array.from(by);
  const brArr = Float64Array.from(br);
  for (let q = 0; q < nq; q++) {
    const x = Xq[q];
    const y = Yq[q];
    let best = Infinity;
    let bj = 0;
    for (let j = 0; j < bxArr.length; j++) {
      const dx = x - bxArr[j];
      const dy = y - byArr[j];
      const d2 = dx * dx + dy * dy;
      if (d2 < best) {
        best = d2;
        bj = j;
      }
    }
    d[q] = Math.sqrt(best);
    rr[q] = brArr[bj];
  }
  return { d, rr };
}

export function buildHairMesh(geo: GeometryData, seed = HAIR_SEED): MeshData {
  const hp = geo.hair.poly;
  const hw = geo.hair.width;
  const harc = geo.hair.arc;
  const HARC = harc[harc.length - 1];
  const rng = new Rng(seed);
  const N = MAIN_STRANDS;
  const M = SAMPLES_PER_STRAND;
  const NM = N * M;
  const t = linspace(0, 1, M);

  // ---------- per-strand parameters ----------
  const uBase = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const uk = rng.random();
    uBase[i] = uk < 0.62 ? rng.uniform(-0.5, 0.5) : clamp(rng.normal(0, 0.23), -0.5, 0.5);
  }
  const sStart = new Float64Array(N);
  const sEnd = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    sStart[i] = rng.uniform(-0.0165, -0.009);
    let e = 1.0 + rng.normal(0, 0.026);
    if (rng.random() < 0.07) e = rng.uniform(0.84, 0.96);
    e = clamp(e, 0.85, 1.06);
    if (rng.random() < 0.04) e = rng.uniform(1.025, 1.06);
    sEnd[i] = e;
  }
  const swayAmp = new Float64Array(N);
  const swayFreq = new Float64Array(N);
  const swayPh = new Float64Array(N);
  const swayAmp2 = new Float64Array(N);
  const swayFreq2 = new Float64Array(N);
  const swayPh2 = new Float64Array(N);
  const flareAmp = new Float64Array(N);
  const zJit = new Float64Array(N);
  const twistBase = new Float64Array(N);
  const twistFreq = new Float64Array(N);
  const twistPh = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    swayAmp[i] = rng.uniform(0.01, 0.06) * (rng.random() < 0.28 ? 1.7 : 1.0);
    swayFreq[i] = rng.uniform(0.5, 2.1);
    swayPh[i] = rng.uniform(0, 2 * Math.PI);
    swayAmp2[i] = rng.uniform(0.003, 0.016);
    swayFreq2[i] = rng.uniform(2.4, 5.2);
    swayPh2[i] = rng.uniform(0, 2 * Math.PI);
    flareAmp[i] = rng.uniform(0.15, 0.95);
    zJit[i] = rng.normal(0, 1);
    twistBase[i] = rng.uniform(-0.42, 0.42);
    twistFreq[i] = rng.uniform(0.3, 1.1);
    twistPh[i] = rng.uniform(0, 2 * Math.PI);
  }

  // ---------- sample parameter s ----------
  const s = new Float64Array(NM);
  for (let i = 0; i < N; i++) {
    const a0 = sStart[i];
    const d = sEnd[i] - a0;
    const off = i * M;
    for (let k = 0; k < M; k++) s[off + k] = a0 + d * t[k];
  }

  // ---------- centerline evaluation with linear extrapolation ----------
  const tx0raw = hp.x[4] - hp.x[0];
  const ty0raw = hp.y[4] - hp.y[0];
  const l0 = Math.hypot(tx0raw, ty0raw);
  const tx0 = tx0raw / l0;
  const ty0 = ty0raw / l0;
  const last = hp.x.length - 1;
  const tx1raw = hp.x[last] - hp.x[last - 4];
  const ty1raw = hp.y[last] - hp.y[last - 4];
  const l1 = Math.hypot(tx1raw, ty1raw);
  const tx1 = tx1raw / l1;
  const ty1 = ty1raw / l1;
  const hw0 = hw[0];
  const hwLast = hw[hw.length - 1];

  const evalCenterline = (sArr: Float64Array): { x: Float64Array; y: Float64Array; w: Float64Array } => {
    const n = sArr.length;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    const w = new Float64Array(n);
    for (let q = 0; q < n; q++) {
      const sq = sArr[q];
      const ap = sq * HARC;
      const apc = Math.min(HARC, Math.max(0, ap));
      let xq = interpScalar(apc, harc, hp.x);
      let yq = interpScalar(apc, harc, hp.y);
      const cw = interpScalar(apc, harc, hw);
      const neg = Math.min(ap, 0);
      const pos = Math.max(ap - HARC, 0);
      xq += neg * tx0 + pos * tx1;
      yq += neg * ty0 + pos * ty1;
      x[q] = xq;
      y[q] = yq;
      w[q] = ap < 0 ? hw0 : ap > HARC ? hwLast * (1 + 0.65 * (sq - 1.0)) : cw;
    }
    return { x, y, w };
  };

  const cl = evalCenterline(s);
  const cx = cl.x;
  const cy = cl.y;
  const wPx = cl.w;

  const ptx = gradientRows(cx, N, M);
  const pty = gradientRows(cy, N, M);
  for (let q = 0; q < NM; q++) {
    const l = Math.hypot(ptx[q], pty[q]) + 1e-12;
    ptx[q] /= l;
    pty[q] /= l;
  }

  // ---------- lateral offset ----------
  const spread = interpArray(s, [-0.02, 0.0, 0.04, 0.1, 0.8, 0.95, 1.0, 1.1], [0.22, 0.28, 0.62, 0.94, 1.0, 1.05, 1.18, 1.55]);
  const uEff = new Float64Array(NM);
  for (let i = 0; i < N; i++) {
    const off = i * M;
    for (let k = 0; k < M; k++) {
      const q = off + k;
      const sq = s[q];
      const sway =
        swayAmp[i] * Math.sin(2 * Math.PI * (swayFreq[i] * sq + swayPh[i])) +
        swayAmp2[i] * Math.sin(2 * Math.PI * (swayFreq2[i] * sq + swayPh2[i]));
      let u = uBase[i] * spread[q] + sway;
      const tip = Math.min(1, Math.max(0, (sq - 0.9) / 0.18));
      u += tip * tip * 0.2 * flareAmp[i] * Math.sign(uBase[i] + 1e-9);
      uEff[q] = u;
    }
  }

  const X = new Float64Array(NM);
  const Y = new Float64Array(NM);
  for (let q = 0; q < NM; q++) {
    const offPx = uEff[q] * wPx[q] * 1.2;
    const px = cx[q] + -pty[q] * offPx;
    const py = cy[q] + ptx[q] * offPx;
    X[q] = toWorldX(px);
    Y[q] = toWorldY(py);
  }

  // ---------- Z height ----------
  const z = new Float64Array(NM);
  for (let i = 0; i < N; i++) {
    const off = i * M;
    for (let k = 0; k < M; k++) {
      const q = off + k;
      const sq = s[q];
      const thick = wPx[q] * SCALE * 0.095;
      const prof = 1.0 - (2.0 * clamp(uEff[q], -1, 1)) ** 2;
      const zTaper = interpScalar(sq, [-0.02, 0.02, 0.06, 0.9, 1.0, 1.1], [0.35, 0.45, 0.85, 1.0, 0.6, 0.25]);
      let zq = thick * (0.3 + 0.55 * prof) * zTaper;
      const jitTaper = interpScalar(sq, [-0.02, 0.03, 0.08, 0.9, 1.05], [0.15, 0.4, 1.0, 1.0, 0.4]);
      zq += zJit[i] * thick * 0.36 * jitTaper;
      zq += thick * 0.1 * Math.sin(2 * Math.PI * (swayFreq[i] * sq + swayPh[i] + 0.2));
      z[q] = Math.max(zq, 0.00012);
    }
  }

  // ---------- lift the whole bundle smoothly over the vertical branch (lower crossing) ----------
  const sProf = linspace(-0.02, 1.12, 260);
  const cProf = evalCenterline(sProf);
  const Xc = new Float64Array(260);
  const Yc = new Float64Array(260);
  for (let q = 0; q < 260; q++) {
    Xc[q] = toWorldX(cProf.x[q]);
    Yc[q] = toWorldY(cProf.y[q]);
  }
  const nearestV = nearestBranchWorld(Xc, Yc, geo.vertical, 6);
  let idxLow = -1;
  let bestLow = Infinity;
  for (let q = 0; q < 260; q++) {
    if (sProf[q] > 0.55 && nearestV.d[q] < bestLow) {
      bestLow = nearestV.d[q];
      idxLow = q;
    }
  }
  if (idxLow < 0) throw new Error("hair crossing with vertical branch not found");
  const sCross = sProf[idxLow];
  const rCross = nearestV.rr[idxLow];
  const hLift = 2.0 * rCross + 0.00025;
  const liftProf = new Float64Array(260);
  for (let q = 0; q < 260; q++) liftProf[q] = hLift * Math.exp(-(((sProf[q] - sCross) / 0.045) ** 2));
  for (let q = 0; q < NM; q++) z[q] += interpScalar(s[q], sProf, liftProf);

  // ---------- root passes UNDER the horizontal branch ----------
  const idxH: number[] = [];
  for (let q = 0; q < NM; q++) if (s[q] < 0.085) idxH.push(q);
  if (idxH.length > 0) {
    const Xq = new Float64Array(idxH.length);
    const Yq = new Float64Array(idxH.length);
    for (let j = 0; j < idxH.length; j++) {
      Xq[j] = X[idxH[j]];
      Yq[j] = Y[idxH[j]];
    }
    const nh = nearestBranchWorld(Xq, Yq, geo.horizontal, 6);
    for (let j = 0; j < idxH.length; j++) {
      const q = idxH[j];
      const d = nh.d[j];
      const rh = nh.rr[j];
      const under = rh - Math.sqrt(Math.max(0, rh * rh - d * d)) - 0.00028;
      const blend = smoothstep((rh + 0.0015 - d) / 0.0015);
      const zq = z[q];
      z[q] = zq * (1 - blend) + Math.min(zq, Math.max(under, 0.0001)) * blend;
    }
  }

  // ---------- ribbon geometry ----------
  const vtxX = gradientRows(X, N, M);
  const vtxY = gradientRows(Y, N, M);
  for (let q = 0; q < NM; q++) {
    const l = Math.hypot(vtxX[q], vtxY[q]) + 1e-12;
    vtxX[q] /= l;
    vtxY[q] /= l;
  }
  const LEFT = 0;
  const RIGHT = 1;
  const positions = new Float64Array(NM * 2 * 3);
  for (let i = 0; i < N; i++) {
    const off = i * M;
    for (let k = 0; k < M; k++) {
      const q = off + k;
      const sq = s[q];
      const bx = -vtxY[q];
      const by = vtxX[q];
      const twist = twistBase[i] * Math.sin(2 * Math.PI * (twistFreq[i] * sq + twistPh[i])) * 0.9;
      const taper = interpScalar(sq, [-0.02, 0.0, 0.06, 0.85, 0.94, 1.0, 1.1], [0.65, 0.8, 1.0, 0.96, 0.8, 0.5, 0.18]);
      const half = 0.5 * 0.0004 * taper;
      const bl = Math.sqrt(1 + twist * twist);
      const bxw = bx / bl;
      const byw = by / bl;
      const bzw = twist / bl;
      const v0 = (q * 2 + LEFT) * 3;
      const v1 = (q * 2 + RIGHT) * 3;
      positions[v0] = X[q] + bxw * half;
      positions[v0 + 1] = Y[q] + byw * half;
      positions[v0 + 2] = z[q] + bzw * half;
      positions[v1] = X[q] - bxw * half;
      positions[v1 + 1] = Y[q] - byw * half;
      positions[v1 + 2] = z[q] - bzw * half;
    }
  }
  const mainVerts = NM * 2;
  const tris: number[] = [];
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < M - 1; k++) {
      const b = (i * M + k) * 2;
      tris.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
  }

  // ---------- colours (linear RGB) ----------
  const mid = [0.745, 0.635, 0.385].map(srgbToLinear);
  const dark = [0.535, 0.425, 0.23].map(srgbToLinear);
  const light = [0.865, 0.79, 0.615].map(srgbToLinear);
  const silverBase = [0.88, 0.845, 0.79].map(srgbToLinear);
  const strandCol = new Float64Array(N * 3);
  for (let i = 0; i < N; i++) {
    const mixT = clamp(rng.normal(0.4, 0.36), 0, 1);
    const bright = Math.exp(rng.normal(0, 0.1));
    const hue = rng.normal(0, 0.018);
    const tone = 0.5 + 0.5 * Math.sin(uBase[i] * 2 * Math.PI * 3.4 + rng.uniform(0, 2 * Math.PI));
    const toneK = 0.82 + 0.32 * clamp(tone + rng.normal(0, 0.22), 0, 1);
    let r: number, g: number, b: number;
    if (mixT < 0.5) {
      r = dark[0] + (mid[0] - dark[0]) * (mixT * 2);
      g = dark[1] + (mid[1] - dark[1]) * (mixT * 2);
      b = dark[2] + (mid[2] - dark[2]) * (mixT * 2);
    } else {
      r = mid[0] + (light[0] - mid[0]) * ((mixT - 0.5) * 2);
      g = mid[1] + (light[1] - mid[1]) * ((mixT - 0.5) * 2);
      b = mid[2] + (light[2] - mid[2]) * ((mixT - 0.5) * 2);
    }
    r *= bright * toneK * (1 + hue);
    g *= bright * toneK * (1 + 0.4 * hue);
    b *= bright * toneK * (1 - 0.8 * hue);
    if (rng.random() < 0.06) {
      const sb = Math.exp(rng.normal(0, 0.05));
      r = silverBase[0] * sb;
      g = silverBase[1] * sb;
      b = silverBase[2] * sb;
    }
    strandCol[i * 3] = clamp(r, 0, 1);
    strandCol[i * 3 + 1] = clamp(g, 0, 1);
    strandCol[i * 3 + 2] = clamp(b, 0, 1);
  }
  const colorsList: number[] = [];
  for (let i = 0; i < N; i++) {
    const cr = strandCol[i * 3];
    const cg = strandCol[i * 3 + 1];
    const cb = strandCol[i * 3 + 2];
    const off = i * M;
    for (let k = 0; k < M; k++) {
      const q = off + k;
      const grad = interpScalar(s[q], [-0.02, 0.0, 0.35, 0.85, 1.0, 1.1], [0.86, 0.9, 0.98, 1.0, 1.05, 1.1]);
      const r = clamp(cr * grad, 0, 1);
      const g = clamp(cg * grad, 0, 1);
      const b = clamp(cb * grad, 0, 1);
      colorsList.push(r, g, b, r, g, b);
    }
  }

  // ---------- flyaway strands ----------
  const flyVerts: number[] = [];
  const flyCols: number[] = [];
  const flyTris: number[] = [];

  const addFlyawayCurve = (
    fx: ArrayLike<number>,
    fy: ArrayLike<number>,
    p: {
      halfW: number;
      cSrgb: [number, number, number];
      zBase: number;
      zAmp: number;
      wobF: number;
      wobPh: number;
      twAmp: number;
    },
  ): void => {
    const Mf = fx.length;
    const wx = new Float64Array(Mf);
    const wy = new Float64Array(Mf);
    for (let k = 0; k < Mf; k++) {
      wx[k] = toWorldX(fx[k]);
      wy[k] = toWorldY(fy[k]);
    }
    const uu = linspace(0, 1, Mf);
    const zf = new Float64Array(Mf);
    for (let k = 0; k < Mf; k++) {
      zf[k] = Math.max(
        p.zBase + p.zAmp * Math.sin(Math.PI * uu[k]) + 0.0001 * Math.sin(2 * Math.PI * (uu[k] * p.wobF + p.wobPh)),
        0.00015,
      );
    }
    const dv = nearestBranchWorld(wx, wy, geo.vertical, 6);
    for (let k = 0; k < Mf; k++) {
      const surf = dv.rr[k] + Math.sqrt(Math.max(0, dv.rr[k] * dv.rr[k] - dv.d[k] * dv.d[k])) + 0.0004;
      zf[k] = Math.max(zf[k], smoothstep((dv.rr[k] + 0.004 - dv.d[k]) / 0.004) * surf);
    }
    const dh = nearestBranchWorld(wx, wy, geo.horizontal, 6);
    for (let k = 0; k < Mf; k++) {
      const surf = dh.rr[k] + Math.sqrt(Math.max(0, dh.rr[k] * dh.rr[k] - dh.d[k] * dh.d[k])) + 0.0004;
      zf[k] = Math.max(zf[k], smoothstep((dh.rr[k] + 0.004 - dh.d[k]) / 0.004) * surf);
    }
    const tx_ = gradient1(wx);
    const ty_ = gradient1(wy);
    for (let k = 0; k < Mf; k++) {
      const tl = Math.hypot(tx_[k], ty_[k]) + 1e-12;
      tx_[k] /= tl;
      ty_[k] /= tl;
    }
    const tw = new Float64Array(Mf);
    const bl_ = new Float64Array(Mf);
    for (let k = 0; k < Mf; k++) {
      tw[k] = p.twAmp * Math.sin(2 * Math.PI * (uu[k] * p.wobF * 0.6 + p.wobPh + 0.3));
      bl_[k] = Math.sqrt(1 + tw[k] * tw[k]);
    }
    const baseIndex = mainVerts + flyVerts.length / 3;
    for (let k = 0; k < Mf; k++) {
      const bx = -ty_[k];
      const by = tx_[k];
      const taper = 0.42 + 0.58 * Math.pow(Math.sin(Math.PI * clamp(uu[k] * 0.9 + 0.08, 0, 1)), 0.6);
      const hw = p.halfW * taper;
      flyVerts.push(
        wx[k] + (bx / bl_[k]) * hw,
        wy[k] + (by / bl_[k]) * hw,
        zf[k] + (tw[k] / bl_[k]) * hw,
        wx[k] - (bx / bl_[k]) * hw,
        wy[k] - (by / bl_[k]) * hw,
        zf[k] - (tw[k] / bl_[k]) * hw,
      );
    }
    for (let k = 0; k < Mf - 1; k++) {
      const a = baseIndex + k * 2;
      flyTris.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    const cLin: [number, number, number] = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      cLin[c] = srgbToLinear(clamp(p.cSrgb[c] + rng.normal(0, 0.022), 0, 1));
    }
    for (let k = 0; k < Mf; k++) {
      const g = interpScalar(uu[k], [0.0, 0.3, 0.8, 1.0], [0.88, 1.0, 1.03, 1.08]);
      const r = clamp(cLin[0] * g, 0, 1);
      const gg = clamp(cLin[1] * g, 0, 1);
      const b = clamp(cLin[2] * g, 0, 1);
      flyCols.push(r, gg, b, r, gg, b);
    }
  };

  // manual flyaways
  for (const ctrl of FLY_CTRL) {
    const dense = catmullRom2D(ctrl, 1.3);
    const arc = cumulativeArc(dense.x, dense.y);
    const total = arc[arc.length - 1];
    const Mf = 48;
    const tt = linspace(0, total, Mf);
    const fx = new Float64Array(Mf);
    const fy = new Float64Array(Mf);
    for (let k = 0; k < Mf; k++) {
      fx[k] = interpScalar(tt[k], arc, dense.x);
      fy[k] = interpScalar(tt[k], arc, dense.y);
    }
    // argument evaluation order mirrors the Python call
    const zAmp = rng.uniform(0.00025, 0.00055);
    const wobF = rng.uniform(0.9, 2.2);
    const wobPh = rng.random();
    addFlyawayCurve(fx, fy, { halfW: 0.00025, cSrgb: [0.82, 0.74, 0.55], zBase: 0.00035, zAmp, wobF, wobPh, twAmp: 0.3 });
  }

  // procedural flyaways peeling off the bundle edges
  for (let kk = 0; kk < FLYAWAYS_PROCEDURAL; kk++) {
    const sa = rng.uniform(0.04, 0.93);
    const ds = rng.uniform(0.07, 0.3);
    const side = rng.random() < 0.5 ? 1.0 : -1.0;
    const bulge = rng.uniform(0.45, 1.6);
    const fallback = rng.random() < 0.5;
    const Mf = 44;
    const uu = linspace(0, 1, Mf);
    const ss = new Float64Array(Mf);
    for (let k = 0; k < Mf; k++) ss[k] = sa + ds * uu[k];
    const ce = evalCenterline(ss);
    const ttx = gradient1(ce.x);
    const tty = gradient1(ce.y);
    for (let k = 0; k < Mf; k++) {
      const l = Math.hypot(ttx[k], tty[k]) + 1e-9;
      ttx[k] /= l;
      tty[k] /= l;
    }
    const wobFreq = rng.uniform(0.7, 1.6);
    const wobPh = rng.random();
    const fx = new Float64Array(Mf);
    const fy = new Float64Array(Mf);
    for (let k = 0; k < Mf; k++) {
      const u = uu[k];
      const bw = ce.w[k];
      const nxx = -tty[k];
      const nyy = ttx[k];
      const wob = 0.07 * Math.sin(2 * Math.PI * (wobFreq * u + wobPh));
      let off: number;
      if (fallback) off = side * bw * (0.4 + bulge * 0.5 * Math.pow(Math.sin(Math.PI * u), 0.85)) + bw * wob;
      else off = side * bw * (0.4 + bulge * Math.pow(u, 1.35)) + bw * wob;
      fx[k] = ce.x[k] + nxx * off;
      fy[k] = ce.y[k] + nyy * off;
    }
    const cSrgb: [number, number, number] = [
      0.79 + rng.normal(0, 0.025),
      0.71 + rng.normal(0, 0.025),
      0.515 + rng.normal(0, 0.025),
    ];
    const zBase = rng.uniform(0.0002, 0.00045);
    const zAmp = rng.uniform(0.00015, 0.00045);
    const wobF = rng.uniform(0.6, 1.6);
    const wobPh2 = rng.random();
    addFlyawayCurve(fx, fy, { halfW: 0.00025, cSrgb, zBase, zAmp, wobF, wobPh: wobPh2, twAmp: 0.32 });
  }

  // ---------- merge ----------
  const totalVerts = mainVerts + flyVerts.length / 3;
  const posAll = new Float32Array(totalVerts * 3);
  for (let q = 0; q < mainVerts * 3; q++) posAll[q] = positions[q];
  for (let q = 0; q < flyVerts.length; q++) posAll[mainVerts * 3 + q] = flyVerts[q];
  const colAll = new Float32Array(totalVerts * 3);
  for (let q = 0; q < colorsList.length; q++) colAll[q] = colorsList[q];
  for (let q = 0; q < flyCols.length; q++) colAll[mainVerts * 3 + q] = flyCols[q];
  const idxAll = new Uint32Array(tris.length + flyTris.length);
  idxAll.set(tris, 0);
  idxAll.set(flyTris, tris.length);
  const normals = computeSmoothNormals(posAll, idxAll);
  return { name: "HorseHair", positions: posAll, normals, indices: idxAll, colors: colAll };
}
