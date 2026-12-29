import {
  loadRemoveFaceImageConfig,
  type RemoveFaceImageConfig,
} from "./config";
import { RemoveFaceImageService } from "./service";

export * from "./types";
export * from "./errors";
export { RemoveFaceImageService } from "./service";
export type { RemoveFaceImageConfig } from "./config";

export const removeFaceImageConfig: RemoveFaceImageConfig =
  loadRemoveFaceImageConfig();

export const removeFaceImageService = new RemoveFaceImageService(
  removeFaceImageConfig,
);
