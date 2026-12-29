import * as path from "path";
import { runPipeline } from "./pipeline/buildAll";

// ../bow/nodejs の再構成パイプラインを移設したもの。
// 固定写真から 3D モデル (GLB) を生成し、プロセス内にキャッシュする。
const DEFAULT_PHOTO_PATH = path.resolve(
  __dirname,
  "../../assets/bow/93203137.jpg",
);

const photoPath = process.env.BOW_PHOTO || DEFAULT_PHOTO_PATH;

let cachedGlb: Buffer | null = null;
let generating: Promise<Buffer> | null = null;

export const getBowModelGlb = async (): Promise<Buffer> => {
  if (cachedGlb !== null) return cachedGlb;
  if (generating === null) {
    generating = runPipeline({ photoPath })
      .then((result) => {
        cachedGlb = result.glb;
        return result.glb;
      })
      .finally(() => {
        generating = null;
      });
  }
  return generating;
};
