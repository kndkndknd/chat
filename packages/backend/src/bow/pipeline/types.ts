import type { Polyline } from "./curves";

export type { Polyline };

/** Raw branch extraction result (before tip extension / robust width). */
export interface BranchShape {
  poly: Polyline;
  width: Float64Array;
  arc: Float64Array;
}

/** 2-D shape data in 1000px photo coordinates (x right, y down). */
export interface GeometryData {
  vertical: BranchShape;
  horizontal: BranchShape;
  hair: BranchShape;
}

export interface PhotoAnalysis {
  /** Source pixel size (e.g. 4000). */
  fullWidth: number;
  fullHeight: number;
  /** Full-resolution sRGB RGB bytes (3 per pixel). */
  full: Uint8Array;
  /** Analysis image size (1000). */
  size: number;
  /** Analysis image, normalized RGB floats (0..1), 3 per pixel. */
  rgb: Float32Array;
  /** R - B warm chroma of the analysis image, 1 per pixel. */
  warm: Float32Array;
}

export interface TextureResult {
  name: string; // e.g. "branch_vertical"
  width: number;
  height: number;
  /** sRGB RGB bytes (3 per pixel, row 0 = top of PNG). */
  rgb: Uint8Array;
  /** Encoded PNG. */
  png: Buffer;
  /** Encoded tangent-space normal map PNG derived from the bark relief + fine grain. */
  normalPng: Buffer;
}

/** Mesh with per-vertex attributes. Positions/normals are in Blender-like Z-up meters. */
export interface MeshData {
  name: string;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** Per-vertex UV (2 per vertex) for textured meshes. */
  uvs?: Float32Array;
  /** Per-vertex linear RGB colors (3 per vertex). */
  colors?: Float32Array;
}

export interface ObjectStats {
  name: string;
  vertices: number;
  triangles: number;
  dimensionsMm: [number, number, number];
}

/** How much of the model surface is an inference for areas that the single photo cannot show. */
export interface InferredStats {
  /** Human-readable rule describing which faces are inferred. */
  rule: string;
  /** Inferred surface area / total rendered surface area (0..1); double-sided hair counts both faces. */
  surfaceAreaRatio: number;
  inferredAreaM2: number;
  totalSurfaceAreaM2: number;
  objects: { name: string; inferredRatio: number; inferredAreaM2: number }[];
}

export interface PipelineStage {
  id: string;
  label: string;
  ms: number;
}

export interface ModelParams {
  scaleMetersPerPx: number;
  mainStrands: number;
  samplesPerStrand: number;
  flyawayManual: number;
  flyawayProcedural: number;
  textureSizes: { vertical: [number, number]; horizontal: [number, number] };
}

export interface ModelMeta {
  id: string;
  generatedAt: string;
  seed: number;
  stats: {
    vertices: number;
    triangles: number;
    glbBytes: number;
    objects: ObjectStats[];
    inferred: InferredStats;
  };
  stages: PipelineStage[];
  photo: {
    file: string;
    width: number;
    height: number;
    analysisSize: number;
  };
  params: ModelParams;
}

export interface ModelStatus {
  status: "idle" | "generating" | "ready" | "error";
  meta?: ModelMeta;
  error?: string;
}

export interface BuildResult {
  glb: Buffer;
  meta: ModelMeta;
  textures: TextureResult[];
  photoPreviewJpeg: Buffer;
}
