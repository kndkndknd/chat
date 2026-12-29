/**
 * Minimal glTF 2.0 binary (.glb) writer for the four model objects.
 * Input meshes are in Blender-like Z-up meters and converted to glTF Y-up (rotation about X):
 *   (x, y, z) -> (x, z, -y)
 * Supports: positions, normals, UV0, vertex colours (COLOR_0, linear RGB), uint32 indices,
 * embedded PNG textures and the specular / sheen / anisotropy material extensions.
 */
import type { MeshData } from "./types";

export interface GltfMaterialDef {
  name: string;
  baseColorTexture?: string; // texture name
  normalTexture?: string; // tangent-space normal map texture name
  normalScale?: number;
  baseColorFactor?: [number, number, number, number];
  roughnessFactor: number;
  metallicFactor?: number;
  doubleSided?: boolean;
  extensions?: Record<string, unknown>;
}

export interface GltfTextureDef {
  name: string;
  png: Buffer;
}

export interface GltfMeshInput {
  mesh: MeshData;
  material: string;
}

export function buildGlb(
  inputs: GltfMeshInput[],
  materialDefs: GltfMaterialDef[],
  textures: GltfTextureDef[],
): Buffer {
  const chunks: Buffer[] = [];
  let byteLength = 0;
  const bufferViews: { buffer: number; byteOffset: number; byteLength: number; target?: number }[] = [];

  const addView = (bytes: Uint8Array, target?: number): number => {
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad > 0) {
      chunks.push(Buffer.alloc(pad));
      byteLength += pad;
    }
    const byteOffset = byteLength;
    const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    chunks.push(buf);
    byteLength += buf.byteLength;
    const view: { buffer: number; byteOffset: number; byteLength: number; target?: number } = {
      buffer: 0,
      byteOffset,
      byteLength: buf.byteLength,
    };
    if (target !== undefined) view.target = target;
    bufferViews.push(view);
    return bufferViews.length - 1;
  };

  const accessors: Record<string, unknown>[] = [];
  const addFloatAccessor = (
    data: Float32Array,
    type: "VEC2" | "VEC3",
    target: number | undefined,
    withMinMax = false,
  ): number => {
    const view = addView(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), target);
    const comps = type === "VEC3" ? 3 : 2;
    const count = data.length / comps;
    const acc: Record<string, unknown> = {
      bufferView: view,
      componentType: 5126,
      count,
      type,
    };
    if (withMinMax) {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < data.length; i += 3) {
        for (let c = 0; c < 3; c++) {
          const v = data[i + c];
          if (v < min[c]) min[c] = v;
          if (v > max[c]) max[c] = v;
        }
      }
      acc.min = min;
      acc.max = max;
    }
    accessors.push(acc);
    return accessors.length - 1;
  };
  const addIndexAccessor = (data: Uint32Array): number => {
    const view = addView(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), 34963);
    accessors.push({ bufferView: view, componentType: 5125, count: data.length, type: "SCALAR" });
    return accessors.length - 1;
  };

  // ---- textures & images ----
  const images: Record<string, unknown>[] = [];
  const glTextures: Record<string, unknown>[] = [];
  const textureIndex: Record<string, number> = {};
  textures.forEach((tex, i) => {
    const view = addView(new Uint8Array(tex.png.buffer, tex.png.byteOffset, tex.png.byteLength));
    images.push({ name: tex.name, mimeType: "image/png", bufferView: view });
    glTextures.push({ sampler: 0, source: i });
    textureIndex[tex.name] = i;
  });

  // ---- materials ----
  const materials: Record<string, unknown>[] = [];
  const materialIndex: Record<string, number> = {};
  const extensionsUsed = new Set<string>();
  materialDefs.forEach((m, i) => {
    const pbr: Record<string, unknown> = {
      metallicFactor: m.metallicFactor ?? 0,
      roughnessFactor: m.roughnessFactor,
    };
    if (m.baseColorTexture) {
      pbr.baseColorTexture = { index: textureIndex[m.baseColorTexture] };
    }
    if (m.baseColorFactor) pbr.baseColorFactor = m.baseColorFactor;
    const mat: Record<string, unknown> = { name: m.name, pbrMetallicRoughness: pbr };
    if (m.normalTexture) {
      const nt: Record<string, unknown> = { index: textureIndex[m.normalTexture] };
      if (m.normalScale !== undefined) nt.scale = m.normalScale;
      mat.normalTexture = nt;
    }
    if (m.doubleSided) mat.doubleSided = true;
    if (m.extensions && Object.keys(m.extensions).length > 0) {
      mat.extensions = m.extensions;
      for (const k of Object.keys(m.extensions)) extensionsUsed.add(k);
    }
    materials.push(mat);
    materialIndex[m.name] = i;
  });

  // ---- meshes ----
  const meshes: Record<string, unknown>[] = [];
  const nodes: Record<string, unknown>[] = [];
  inputs.forEach(({ mesh, material }, meshIdx) => {
    const nVerts = mesh.positions.length / 3;
    // Blender Z-up -> glTF Y-up
    const posG = new Float32Array(mesh.positions.length);
    const nrmG = new Float32Array(mesh.normals.length);
    for (let v = 0; v < nVerts; v++) {
      const o = v * 3;
      posG[o] = mesh.positions[o];
      posG[o + 1] = mesh.positions[o + 2];
      posG[o + 2] = -mesh.positions[o + 1];
      nrmG[o] = mesh.normals[o];
      nrmG[o + 1] = mesh.normals[o + 2];
      nrmG[o + 2] = -mesh.normals[o + 1];
    }
    const attributes: Record<string, number> = {};
    attributes.POSITION = addFloatAccessor(posG, "VEC3", 34962, true);
    attributes.NORMAL = addFloatAccessor(nrmG, "VEC3", 34962);
    if (mesh.uvs) attributes.TEXCOORD_0 = addFloatAccessor(mesh.uvs, "VEC2", 34962);
    if (mesh.colors) attributes.COLOR_0 = addFloatAccessor(mesh.colors, "VEC3", 34962);
    const indices = addIndexAccessor(mesh.indices);
    const materialId = materialIndex[material];
    if (materialId === undefined) throw new Error(`unknown material ${material}`);
    meshes.push({
      name: mesh.name,
      primitives: [{ attributes, indices, material: materialId, mode: 4 }],
    });
    nodes.push({ mesh: meshIdx, name: mesh.name });
  });

  // final BIN padding
  const binPad = (4 - (byteLength % 4)) % 4;
  if (binPad > 0) {
    chunks.push(Buffer.alloc(binPad));
    byteLength += binPad;
  }
  const bin = Buffer.concat(chunks, byteLength);

  const jsonObj: Record<string, unknown> = {
    asset: { version: "2.0", generator: "bow-nodejs 0.1.0" },
    scene: 0,
    scenes: [{ name: "TwigsAndHair", nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.byteLength }],
  };
  if (images.length > 0) {
    jsonObj.images = images;
    jsonObj.textures = glTextures;
    jsonObj.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
  }
  if (extensionsUsed.size > 0) {
    jsonObj.extensionsUsed = Array.from(extensionsUsed).sort();
  }

  let jsonBuf = Buffer.from(JSON.stringify(jsonObj), "utf8");
  const jsonPad = (4 - (jsonBuf.byteLength % 4)) % 4;
  if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const total = 12 + 8 + jsonBuf.byteLength + 8 + bin.byteLength;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0); // "glTF"
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonBuf.byteLength, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // "JSON"
  jsonBuf.copy(out, 20);
  const binHeader = 20 + jsonBuf.byteLength;
  out.writeUInt32LE(bin.byteLength, binHeader);
  out.writeUInt32LE(0x004e4942, binHeader + 4); // "BIN\0"
  bin.copy(out, binHeader + 8);
  return out;
}
