/** Per-vertex smooth normals from triangle geometry (area-weighted accumulation). */
export function computeSmoothNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const nVerts = positions.length / 3;
  const normals = new Float32Array(nVerts * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t] * 3;
    const ib = indices[t + 1] * 3;
    const ic = indices[t + 2] * 3;
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    normals[ia] += nx; normals[ia + 1] += ny; normals[ia + 2] += nz;
    normals[ib] += nx; normals[ib + 1] += ny; normals[ib + 2] += nz;
    normals[ic] += nx; normals[ic + 1] += ny; normals[ic + 2] += nz;
  }
  for (let v = 0; v < nVerts; v++) {
    const o = v * 3;
    const l = Math.hypot(normals[o], normals[o + 1], normals[o + 2]);
    if (l > 1e-12) {
      normals[o] /= l;
      normals[o + 1] /= l;
      normals[o + 2] /= l;
    } else {
      normals[o] = 0;
      normals[o + 1] = 0;
      normals[o + 2] = 1;
    }
  }
  return normals;
}

export function computeDimensionsMm(positions: Float32Array): [number, number, number] {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return [
    Math.round((maxX - minX) * 1e5) / 100, // mm with 2 decimals
    Math.round((maxY - minY) * 1e5) / 100,
    Math.round((maxZ - minZ) * 1e5) / 100,
  ];
}
