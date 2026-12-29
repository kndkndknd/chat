/** Coordinate conventions shared by the geometry builders. */
export const SCALE = 0.0008; // meters per 1000px-analysis pixel (assumed: vertical branch diameter ~9-12 mm)
export const CENTER = 500;

/** photo analysis px (x right, y down) -> Blender-like Z-up world (meters). */
export function toWorldX(px: number): number {
  return (px - CENTER) * SCALE;
}
export function toWorldY(py: number): number {
  return -(py - CENTER) * SCALE;
}

/** glTF Y-up conversion from Blender Z-up: (x, y, z) -> (x, z, -y). */
export function toGltfXYZ(x: number, y: number, z: number, out: Float32Array, offset: number): void {
  out[offset] = x;
  out[offset + 1] = z;
  out[offset + 2] = -y;
}
