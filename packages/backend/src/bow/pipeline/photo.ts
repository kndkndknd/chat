import sharp from "sharp";
import type { PhotoAnalysis } from "./types";

/**
 * Decode the reference JPEG with sharp and build:
 *  - full-resolution sRGB RGB bytes for the bark-texture sampler
 *  - a 1000 px analysis image (area-averaged, matching the 1000px downscale of the Python pipeline)
 *  - the warm chroma channel (R - B) used for foreground separation
 */
export async function loadPhotoForAnalysis(path: string, analysisSize = 1000): Promise<PhotoAnalysis> {
  const { data, info } = await sharp(path)
    .removeAlpha()
    .toColorspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (info.channels !== 3) {
    throw new Error(`unexpected channel count from sharp: ${info.channels}`);
  }
  const W = info.width;
  const H = info.height;
  const full = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

  // Analysis image: Lanczos3 resize to 1000 px (the reference pipeline used ImageMagick's
  // default Lanczos resize, and sharp's lanczos3 matches it far more closely than a box filter).
  const S = analysisSize;
  const { data: smallData } = await sharp(path)
    .resize(S, S, { fit: "fill", kernel: "lanczos3" })
    .removeAlpha()
    .toColorspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const small = new Uint8Array(smallData.buffer, smallData.byteOffset, smallData.byteLength);

  const rgb = new Float32Array(S * S * 3);
  const warm = new Float32Array(S * S);
  const inv = 1 / 255;
  for (let p = 0; p < S * S; p++) {
    const o = p * 3;
    const rf = Math.fround(small[o] * inv);
    const gf = Math.fround(small[o + 1] * inv);
    const bf = Math.fround(small[o + 2] * inv);
    rgb[o] = rf;
    rgb[o + 1] = gf;
    rgb[o + 2] = bf;
    warm[p] = Math.fround(rf - bf);
  }
  return { fullWidth: W, fullHeight: H, full, size: S, rgb, warm };
}

/** 1000px JPEG preview of the reference photo for the web UI (photo compare / overlay). */
export async function makePhotoPreview(path: string, size = 1000): Promise<Buffer> {
  return sharp(path)
    .resize(size, size, { fit: "cover" })
    .jpeg({ quality: 90, chromaSubsampling: "4:4:4" })
    .toBuffer();
}
