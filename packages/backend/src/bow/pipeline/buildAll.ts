/**
 * Full reproduction pipeline: photo -> analysis -> 2D shapes -> bark textures -> meshes -> GLB.
 * Pure Node.js / TypeScript (no Blender). Deterministic for the fixed reference photo.
 */
import { performance } from "node:perf_hooks";
import { basename } from "node:path";
import { SCALE } from "./coords";
import { buildBandMesh, buildBranchMesh } from "./buildBranches";
import {
  buildHairMesh,
  FLYAWAYS_MANUAL,
  FLYAWAYS_PROCEDURAL,
  HAIR_SEED,
  MAIN_STRANDS,
  SAMPLES_PER_STRAND,
} from "./buildHair";
import { extractBranches } from "./extractBranches";
import { extractHair } from "./extractHair";
import { buildGlb, type GltfMaterialDef } from "./glb";
import { computeDimensionsMm } from "./meshUtils";
import { loadPhotoForAnalysis, makePhotoPreview } from "./photo";
import { prepareGeometry } from "./prepareGeometry";
import { makeBranchTexture } from "./textureBranches";
import type { BuildResult, InferredStats, MeshData, ModelMeta, ObjectStats, PipelineStage } from "./types";

/**
 * Measure how much of the rendered surface is a blind-spot inference.
 * - Closed tubes (twigs, knot band): faces whose outward normal points down (Blender -Z) are the
 *   underside resting on / facing the paper and are never seen by the top-down photo.
 * - Horse hair: single-layer ribbons rendered double-sided, so the photo shows the top face and
 *   the back face (half of the rendered surface) is inferred.
 */
function measureSurface(mesh: MeshData): { area: number; underside: number } {
  const p = mesh.positions;
  const idx = mesh.indices;
  let area = 0;
  let underside = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t] * 3;
    const ib = idx[t + 1] * 3;
    const ic = idx[t + 2] * 3;
    const e1x = p[ib] - p[ia], e1y = p[ib + 1] - p[ia + 1], e1z = p[ib + 2] - p[ia + 2];
    const e2x = p[ic] - p[ia], e2y = p[ic + 1] - p[ia + 1], e2z = p[ic + 2] - p[ia + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len === 0) continue;
    const a = 0.5 * len;
    area += a;
    if (nz / len < -0.05) underside += a;
  }
  return { area, underside };
}

function computeInferredStats(meshes: MeshData[]): InferredStats {
  let inferredTotal = 0;
  let surfaceTotal = 0;
  const objects = meshes.map((m) => {
    const { area, underside } = measureSurface(m);
    const doubleSided = m.name === "HorseHair";
    const total = doubleSided ? area * 2 : area;
    const inferred = doubleSided ? area : underside;
    inferredTotal += inferred;
    surfaceTotal += total;
    return {
      name: m.name,
      inferredRatio: total > 0 ? Math.round((inferred / total) * 10000) / 10000 : 0,
      inferredAreaM2: Math.round(inferred * 1e6) / 1e6,
    };
  });
  return {
    rule: "下向き法線の面（枝・結び目バンドの下面）＋両面リボンの裏面（馬毛）",
    surfaceAreaRatio: surfaceTotal > 0 ? Math.round((inferredTotal / surfaceTotal) * 10000) / 10000 : 0,
    inferredAreaM2: Math.round(inferredTotal * 1e6) / 1e6,
    totalSurfaceAreaM2: Math.round(surfaceTotal * 1e6) / 1e6,
    objects,
  };
}

export interface PipelineOptions {
  photoPath: string;
  seed?: number;
}

const VERTICAL_TEX = { width: 2048, height: 256 } as const;
const HORIZONTAL_TEX = { width: 1024, height: 256 } as const;

export async function runPipeline(opts: PipelineOptions): Promise<BuildResult> {
  const seed = opts.seed ?? HAIR_SEED;
  const stages: PipelineStage[] = [];
  let t0 = performance.now();
  const lap = (id: string, label: string) => {
    const now = performance.now();
    stages.push({ id, label, ms: Math.round((now - t0) * 10) / 10 });
    t0 = now;
  };

  // 1. decode + analysis image
  const photo = await loadPhotoForAnalysis(opts.photoPath, 1000);
  lap("decode", "写真デコード・解析画像");

  // 2. branch extraction
  const rawBranches = extractBranches(photo.warm, photo.size);
  lap("branches", "枝の中心線・幅抽出");

  // 3. hair extraction
  const rawHair = extractHair(photo.warm, rawBranches.vertical, rawBranches.horizontal);
  lap("hair", "毛束の中心線・幅抽出");

  // 4. geometry preparation
  const geo = prepareGeometry(rawBranches, rawHair);
  lap("geometry", "形状データ調整");

  // 5. bark textures from the 4000px photo
  const texV = await makeBranchTexture(
    "vertical",
    geo.vertical,
    photo.full,
    photo.fullWidth,
    photo.fullHeight,
    VERTICAL_TEX.width,
    VERTICAL_TEX.height,
    { lighten: 0.69, contrast: 1.26, sat: 0.9 },
  );
  const texH = await makeBranchTexture(
    "horizontal",
    geo.horizontal,
    photo.full,
    photo.fullWidth,
    photo.fullHeight,
    HORIZONTAL_TEX.width,
    HORIZONTAL_TEX.height,
    { lighten: 0.69, contrast: 1.26, sat: 0.9 },
  );
  const textures = [texV, texH];
  lap("textures", "樹皮テクスチャ生成");

  // 6. meshes
  // Finer tessellation than the Blender original (NS 28/24, step 0.65 px) so the added bark
  // ridges/grain (see buildBranchMesh) resolve as visible surface roughness instead of flat shading.
  const meshVertical = buildBranchMesh("vertical", geo.vertical, geo, {
    NS: 28,
    step: 0.65,
    useLift: false,
    tiltStart: 0.55,
    tiltEnd: 0.45,
    phase: 0.37,
  });
  const meshHorizontal = buildBranchMesh("horizontal", geo.horizontal, geo, {
    NS: 24,
    step: 0.65,
    useLift: true,
    tiltStart: 0.5,
    tiltEnd: 0.55,
    phase: 0.81,
  });
  const meshBand = buildBandMesh(geo);
  const meshHair = buildHairMesh(geo, seed);
  lap("meshes", "メッシュ生成（枝・毛）");

  // 7. GLB
  const materialDefs: GltfMaterialDef[] = [
    {
      name: "Bark_Vertical",
      baseColorTexture: texV.name,
      normalTexture: `${texV.name}_normal`,
      normalScale: 1.0,
      roughnessFactor: 0.52,
    },
    {
      name: "Bark_Horizontal",
      baseColorTexture: texH.name,
      normalTexture: `${texH.name}_normal`,
      normalScale: 1.0,
      roughnessFactor: 0.54,
    },
    {
      name: "BlackBand",
      baseColorFactor: [0.012, 0.012, 0.014, 1],
      roughnessFactor: 0.42,
    },
    {
      // Sheen is kept warm and moderate: a neutral, strong sheen (like the Blender glTF export)
      // washes the golden vertex colours out into white highlights in generic PBR viewers.
      name: "HorseHair",
      roughnessFactor: 0.4,
      doubleSided: true,
      extensions: {
        KHR_materials_sheen: { sheenColorFactor: [0.5, 0.42, 0.3], sheenRoughnessFactor: 0.5 },
        KHR_materials_anisotropy: { anisotropyStrength: 0.3 },
      },
    },
  ];
  const orderedMeshes: { mesh: MeshData; material: string }[] = [
    { mesh: meshVertical, material: "Bark_Vertical" },
    { mesh: meshHorizontal, material: "Bark_Horizontal" },
    { mesh: meshBand, material: "BlackBand" },
    { mesh: meshHair, material: "HorseHair" },
  ];
  const glbTextures = textures.flatMap((t) => [
    { name: t.name, png: t.png },
    { name: `${t.name}_normal`, png: t.normalPng },
  ]);
  const glb = buildGlb(orderedMeshes, materialDefs, glbTextures);
  lap("glb", "GLB 書き出し");

  // 8. stats + meta
  const objects: ObjectStats[] = orderedMeshes.map(({ mesh }) => ({
    name: mesh.name,
    vertices: mesh.positions.length / 3,
    triangles: mesh.indices.length / 3,
    dimensionsMm: computeDimensionsMm(mesh.positions),
  }));
  const totalVertices = objects.reduce((a, o) => a + o.vertices, 0);
  const totalTriangles = objects.reduce((a, o) => a + o.triangles, 0);

  const meta: ModelMeta = {
    id: `bow-${Date.now()}`,
    generatedAt: new Date().toISOString(),
    seed,
    stats: {
      vertices: totalVertices,
      triangles: totalTriangles,
      glbBytes: glb.byteLength,
      objects,
      inferred: computeInferredStats(orderedMeshes.map((m) => m.mesh)),
    },
    stages,
    photo: {
      file: basename(opts.photoPath),
      width: photo.fullWidth,
      height: photo.fullHeight,
      analysisSize: photo.size,
    },
    params: {
      scaleMetersPerPx: SCALE,
      mainStrands: MAIN_STRANDS,
      samplesPerStrand: SAMPLES_PER_STRAND,
      flyawayManual: FLYAWAYS_MANUAL,
      flyawayProcedural: FLYAWAYS_PROCEDURAL,
      textureSizes: {
        vertical: [VERTICAL_TEX.width, VERTICAL_TEX.height],
        horizontal: [HORIZONTAL_TEX.width, HORIZONTAL_TEX.height],
      },
    },
  };

  const photoPreviewJpeg = await makePhotoPreview(opts.photoPath, 1000);

  return { glb, meta, textures, photoPreviewJpeg };
}
