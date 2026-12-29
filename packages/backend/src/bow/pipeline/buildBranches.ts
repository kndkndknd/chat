/**
 * Mesh builders for the two twigs and the black knot band, ported from build_model.py.
 * All positions are in Blender-like Z-up meters; glTF Y-up conversion happens in the GLB writer.
 */
import { SCALE, toWorldX, toWorldY } from "./coords";
import { gradient1, interpArray, interpScalar, linspace, roundHalfEven, smoothstep } from "./math";
import { computeSmoothNormals } from "./meshUtils";
import { fbm2 } from "./noise";
import type { BranchShape, GeometryData, MeshData } from "./types";

/** Height lift (m) for the horizontal branch where it crosses over the vertical branch. */
export function branchLiftHorizontal(
  px: ArrayLike<number>,
  py: ArrayLike<number>,
  snew: ArrayLike<number>,
  geo: GeometryData,
): Float64Array {
  const vp = geo.vertical.poly;
  const vw = geo.vertical.width;
  const stride = 4;
  const vx: number[] = [];
  const vy: number[] = [];
  const vrad: number[] = [];
  for (let i = 0; i < vp.x.length; i += stride) {
    vx.push(vp.x[i]);
    vy.push(vp.y[i]);
    vrad.push((vw[i] / 2) * SCALE);
  }
  const n = px.length;
  const lift = new Float64Array(n);
  const sLast = snew[n - 1];
  for (let i = 0; i < n; i++) {
    let best = Infinity;
    let bestJ = 0;
    for (let j = 0; j < vx.length; j++) {
      const dx = px[i] - vx[j];
      const dy = py[i] - vy[j];
      const d2 = dx * dx + dy * dy;
      if (d2 < best) {
        best = d2;
        bestJ = j;
      }
    }
    const dmin = Math.sqrt(best);
    const rv = vrad[bestJ];
    const dm = dmin * SCALE;
    let l = 2 * rv * Math.exp(-((dm / (0.85 * rv)) ** 2));
    l *= smoothstep(snew[i] / 8.0) * smoothstep((sLast - snew[i]) / 8.0);
    lift[i] = l;
  }
  return lift;
}

export interface BranchBuildOptions {
  NS: number;
  step?: number;
  useLift: boolean;
  tiltStart: number;
  tiltEnd: number;
  phase: number;
  noiseAmp?: number;
  /** Additional roughness: longitudinal bark ridges and fine granular bump (fractions of the radius). */
  ridgeAmp?: number;
  grainAmp?: number;
  /** How much of the roughness is kept at the photographed silhouette (0..1 reduction of sin^2). */
  silKeep?: number;
}

export function buildBranchMesh(
  name: "vertical" | "horizontal",
  shape: BranchShape,
  geo: GeometryData,
  opts: BranchBuildOptions,
): MeshData {
  const step = opts.step ?? 1.0;
  const NS = opts.NS;
  const noiseAmp = opts.noiseAmp ?? 0.032;
  const ridgeAmp = opts.ridgeAmp ?? 0.03;
  const grainAmp = opts.grainAmp ?? 0.036;
  const silKeep = opts.silKeep ?? 0.35;
  const grainSeed = Math.round(opts.phase * 1000) + 17;
  const { poly, width, arc } = shape;
  const total = arc[arc.length - 1];
  const n = roundHalfEven(total / step) + 1;
  const snew = linspace(0, total, n);
  const px = interpArray(snew, arc, poly.x);
  const py = interpArray(snew, arc, poly.y);
  const wpx = interpArray(snew, arc, width);
  const r = new Float64Array(n);
  for (let i = 0; i < n; i++) r[i] = (wpx[i] / 2) * SCALE;
  const tx = gradient1(px);
  const ty = gradient1(py);
  const nx = new Float64Array(n);
  const ny = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const tl = Math.hypot(tx[i], ty[i]) + 1e-9;
    tx[i] /= tl;
    ty[i] /= tl;
    nx[i] = -ty[i];
    ny[i] = tx[i];
  }
  const zc = new Float64Array(n);
  if (opts.useLift) {
    const lift = branchLiftHorizontal(px, py, snew, geo);
    for (let i = 0; i < n; i++) zc[i] = r[i] + lift[i];
  } else {
    for (let i = 0; i < n; i++) zc[i] = r[i];
  }

  const theta = new Float64Array(NS);
  for (let j = 0; j < NS; j++) theta[j] = (2 * Math.PI * j) / NS;

  const cols = NS + 1; // duplicated seam column
  const rx = new Float64Array(n * cols);
  const ry = new Float64Array(n * cols);
  const rz = new Float64Array(n * cols);
  for (let i = 0; i < n; i++) {
    const si = snew[i];
    const ramp = Math.min(1, Math.min(i, n - 1 - i) / 8.0);
    const rPx = wpx[i] / 2;
    for (let jj = 0; jj < cols; jj++) {
      const j = jj === NS ? 0 : jj;
      const th = theta[j];
      const sinT = Math.sin(th);
      const cosT = Math.cos(th);
      // low-frequency lumpiness (same character as the Blender original)
      const low =
        0.55 * Math.sin(2 * Math.PI * (si / 23.0 + opts.phase) + 1.2 * Math.sin(th * 2 + si / 31.0 + opts.phase)) +
        0.35 * Math.sin(th * 3 - si / 11.0 + 2.0 * opts.phase) +
        0.25 * Math.sin(th * 1 + si / 6.5 + 1.7 * opts.phase);
      // surface roughness: bark furrows running along the twig + fine granular value-noise bumps.
      // The noise lives in pixel space along the branch and around the circumference (th * radius),
      // so the ridge/grain size is roughly isotropic in millimetres.
      const ridge = Math.sin(th * 9.0 + 1.15 * Math.sin(si / 17.0 + 2.0 * opts.phase) + 3.0 * opts.phase);
      const grain = fbm2(si * 0.52, th * rPx * 0.52, grainSeed, 2);
      let rel = noiseAmp * low + ridgeAmp * ridge + grainAmp * grain;
      rel *= ramp;
      // keep most of the roughness at the silhouette, but not all of it, so the top-down outline
      // still follows the photographed width profile (within a couple of percent)
      rel *= 1.0 - silKeep * sinT * sinT;
      const shapeF = 1.0 + rel;
      const o = i * cols + jj;
      rx[o] = px[i] + nx[i] * (wpx[i] / 2) * sinT * shapeF;
      ry[o] = py[i] + ny[i] * (wpx[i] / 2) * sinT * shapeF;
      rz[o] = zc[i] + r[i] * cosT * shapeF;
    }
  }
  // slanted cuts at both tips
  const tips: [number, number, number][] = [
    [0, opts.tiltStart, -1.0],
    [n - 1, opts.tiltEnd, 1.0],
  ];
  for (const [idx, tilt, sgn] of tips) {
    for (let jj = 0; jj < cols; jj++) {
      const th = theta[jj === NS ? 0 : jj];
      const rr = r[idx] / SCALE;
      const dpx = sgn * tilt * rr * Math.sin(th - 0.6 + 2.0 * opts.phase);
      const o = idx * cols + jj;
      rx[o] += tx[idx] * dpx;
      ry[o] += ty[idx] * dpx;
    }
  }

  // ---- assemble vertices ----
  const sideCount = n * cols;
  const nVerts = sideCount + 2 * (NS + 1);
  const pos = new Float64Array(nVerts * 3);
  const uv = new Float32Array(nVerts * 2);
  const nrm = new Float64Array(nVerts * 3);

  for (let i = 0; i < n; i++) {
    for (let jj = 0; jj < cols; jj++) {
      const v = i * cols + jj;
      const o = i * cols + jj;
      pos[v * 3] = toWorldX(rx[o]);
      pos[v * 3 + 1] = toWorldY(ry[o]);
      pos[v * 3 + 2] = rz[o];
      uv[v * 2] = snew[i] / total;
      uv[v * 2 + 1] = 0.5 + jj / NS;
    }
  }

  // ---- side indices + smooth grid normals ----
  const tris: number[] = [];
  const gridAcc = new Float64Array(n * NS * 3);
  const addToGrid = (gi: number, nxv: number, nyv: number, nzv: number) => {
    gridAcc[gi * 3] += nxv;
    gridAcc[gi * 3 + 1] += nyv;
    gridAcc[gi * 3 + 2] += nzv;
  };
  const sideVert = (i: number, jj: number) => i * cols + jj;
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < NS; j++) {
      const a = sideVert(i, j);
      const b = sideVert(i, j + 1);
      const c = sideVert(i + 1, j + 1);
      const d = sideVert(i + 1, j);
      tris.push(a, b, c, a, c, d);
      const gA = i * NS + j;
      const gB = i * NS + ((j + 1) % NS);
      const gC = (i + 1) * NS + ((j + 1) % NS);
      const gD = (i + 1) * NS + j;
      const accTri = (i0: number, i1: number, i2: number, g0: number, g1: number, g2: number) => {
        const o0 = i0 * 3, o1 = i1 * 3, o2 = i2 * 3;
        const e1x = pos[o1] - pos[o0], e1y = pos[o1 + 1] - pos[o0 + 1], e1z = pos[o1 + 2] - pos[o0 + 2];
        const e2x = pos[o2] - pos[o0], e2y = pos[o2 + 1] - pos[o0 + 1], e2z = pos[o2 + 2] - pos[o0 + 2];
        const cx = e1y * e2z - e1z * e2y;
        const cy = e1z * e2x - e1x * e2z;
        const cz = e1x * e2y - e1y * e2x;
        addToGrid(g0, cx, cy, cz);
        addToGrid(g1, cx, cy, cz);
        addToGrid(g2, cx, cy, cz);
      };
      accTri(a, b, c, gA, gB, gC);
      accTri(a, c, d, gA, gC, gD);
    }
  }
  for (let g = 0; g < n * NS; g++) {
    const l = Math.hypot(gridAcc[g * 3], gridAcc[g * 3 + 1], gridAcc[g * 3 + 2]);
    if (l > 1e-12) {
      gridAcc[g * 3] /= l;
      gridAcc[g * 3 + 1] /= l;
      gridAcc[g * 3 + 2] /= l;
    }
  }
  for (let i = 0; i < n; i++) {
    for (let jj = 0; jj < cols; jj++) {
      const v = i * cols + jj;
      const g = i * NS + (jj === NS ? 0 : jj);
      nrm[v * 3] = gridAcc[g * 3];
      nrm[v * 3 + 1] = gridAcc[g * 3 + 1];
      nrm[v * 3 + 2] = gridAcc[g * 3 + 2];
    }
  }

  // ---- caps (flat shaded, separate vertices) ----
  const addCap = (ringRow: number, centerVertex: number, rimBase: number, desired: [number, number, number], uvValue: [number, number]) => {
    // center = mean of ring positions
    let cx = 0, cy = 0, cz = 0;
    for (let j = 0; j < NS; j++) {
      const src = sideVert(ringRow, j) * 3;
      cx += pos[src];
      cy += pos[src + 1];
      cz += pos[src + 2];
    }
    cx /= NS; cy /= NS; cz /= NS;
    pos[centerVertex * 3] = cx;
    pos[centerVertex * 3 + 1] = cy;
    pos[centerVertex * 3 + 2] = cz;
    uv[centerVertex * 2] = uvValue[0];
    uv[centerVertex * 2 + 1] = uvValue[1];
    for (let j = 0; j < NS; j++) {
      const src = sideVert(ringRow, j) * 3;
      const dst = rimBase + j;
      pos[dst * 3] = pos[src];
      pos[dst * 3 + 1] = pos[src + 1];
      pos[dst * 3 + 2] = pos[src + 2];
      uv[dst * 2] = uvValue[0];
      uv[dst * 2 + 1] = uvValue[1];
    }
    // choose winding so the geometric normal agrees with `desired`
    const p0 = centerVertex * 3, p1 = rimBase * 3, p2 = (rimBase + 1) * 3;
    const e1x = pos[p1] - pos[p0], e1y = pos[p1 + 1] - pos[p0 + 1], e1z = pos[p1 + 2] - pos[p0 + 2];
    const e2x = pos[p2] - pos[p0], e2y = pos[p2 + 1] - pos[p0 + 1], e2z = pos[p2 + 2] - pos[p0 + 2];
    const gx = e1y * e2z - e1z * e2y, gy = e1z * e2x - e1x * e2z, gz = e1x * e2y - e1y * e2x;
    const flip = gx * desired[0] + gy * desired[1] + gz * desired[2] < 0;
    for (let j = 0; j < NS; j++) {
      const j2 = (j + 1) % NS;
      if (flip) tris.push(centerVertex, rimBase + j2, rimBase + j);
      else tris.push(centerVertex, rimBase + j, rimBase + j2);
    }
    for (let j = 0; j < NS; j++) {
      const v = rimBase + j;
      nrm[v * 3] = desired[0];
      nrm[v * 3 + 1] = desired[1];
      nrm[v * 3 + 2] = desired[2];
    }
    nrm[p0] = desired[0];
    nrm[p0 + 1] = desired[1];
    nrm[p0 + 2] = desired[2];
  };
  const startCenter = sideCount;
  const startRim = sideCount + 1;
  const endCenter = sideCount + 1 + NS;
  const endRim = sideCount + 2 + NS;
  // world tangents at the tips: photo (tx, ty) -> world (tx, -ty)
  const desiredStart: [number, number, number] = [-tx[0], ty[0], 0];
  const desiredEnd: [number, number, number] = [tx[n - 1], -ty[n - 1], 0];
  addCap(0, startCenter, startRim, desiredStart, [0.003, 0.5]);
  addCap(n - 1, endCenter, endRim, desiredEnd, [0.997, 0.5]);

  return {
    name,
    positions: Float32Array.from(pos),
    normals: Float32Array.from(nrm),
    indices: Uint32Array.from(tris),
    uvs: uv,
  };
}

interface BranchFrame {
  x: number;
  y: number;
  tx: number;
  ty: number;
  R: number;
}

function evalBranchFrame(shape: BranchShape, sPx: number): BranchFrame {
  const { poly, width, arc } = shape;
  const total = arc[arc.length - 1];
  const x = interpScalar(sPx, arc, poly.x);
  const y = interpScalar(sPx, arc, poly.y);
  const w = interpScalar(sPx, arc, width);
  const d = 2.0;
  const sm = Math.max(0, Math.min(total, sPx - d));
  const sp = Math.max(0, Math.min(total, sPx + d));
  const x0 = interpScalar(sm, arc, poly.x);
  const y0 = interpScalar(sm, arc, poly.y);
  const x1 = interpScalar(sp, arc, poly.x);
  const y1 = interpScalar(sp, arc, poly.y);
  let tx = x1 - x0;
  let ty = y1 - y0;
  const l = Math.hypot(tx, ty) + 1e-9;
  tx /= l;
  ty /= l;
  return { x, y, tx, ty, R: (w / 2) * SCALE };
}

export function buildBandMesh(geo: GeometryData): MeshData {
  const ha = geo.horizontal.arc;
  const hx = geo.horizontal.poly.x;
  const sA = interpScalar(325.5, hx, ha);
  const sB = interpScalar(336.5, hx, ha);
  const NS = 20;
  const NR = 2;
  const theta = new Float64Array(NS);
  for (let j = 0; j < NS; j++) theta[j] = (2 * Math.PI * j) / NS;

  const sVals = [sA, sB];
  const frames = sVals.map((s) => evalBranchFrame(geo.horizontal, s));
  const pxB = sVals.map((s) => interpScalar(s, ha, hx));
  const pyB = sVals.map((s) => interpScalar(s, ha, geo.horizontal.poly.y));
  const lift = branchLiftHorizontal(pxB, pyB, sVals, geo);
  const zc = frames.map((f, k) => f.R + lift[k]);

  const nVerts = 2 * NR * NS;
  const pos = new Float64Array(nVerts * 3);
  for (let k = 0; k < 2; k++) {
    for (let m = 0; m < NR; m++) {
      const rr = frames[k].R + (m === 0 ? 0.0008 : 0.00015);
      for (let j = 0; j < NS; j++) {
        const nxPx = -frames[k].ty;
        const nyPx = frames[k].tx;
        const px = pxB[k] + nxPx * (frames[k].R / SCALE) * Math.sin(theta[j]);
        const py = pyB[k] + nyPx * (frames[k].R / SCALE) * Math.sin(theta[j]);
        const vi = (k * NR + m) * NS + j;
        pos[vi * 3] = toWorldX(px);
        pos[vi * 3 + 1] = toWorldY(py);
        pos[vi * 3 + 2] = zc[k] + rr * Math.cos(theta[j]);
      }
    }
  }
  const vi = (k: number, m: number, j: number) => (k * NR + m) * NS + (((j % NS) + NS) % NS);
  const tris: number[] = [];
  const quad = (a: number, b: number, c: number, d: number) => tris.push(a, b, c, a, c, d);
  // outer surface (m = 0)
  for (let j = 0; j < NS; j++) {
    quad(vi(0, 0, j), vi(0, 0, j + 1), vi(1, 0, j + 1), vi(1, 0, j));
  }
  // rim at s_a: faces -T
  for (let j = 0; j < NS; j++) {
    quad(vi(0, 1, j), vi(0, 1, j + 1), vi(0, 0, j + 1), vi(0, 0, j));
  }
  // rim at s_b: faces +T
  for (let j = 0; j < NS; j++) {
    quad(vi(1, 0, j), vi(1, 0, j + 1), vi(1, 1, j + 1), vi(1, 1, j));
  }
  const positions = Float32Array.from(pos);
  const indices = Uint32Array.from(tris);
  const normals = computeSmoothNormals(positions, indices);
  return { name: "KnotBand", positions, normals, indices };
}
