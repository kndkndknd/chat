import { removeFaceImageService } from "../removeFaceImage";
import {
  loadFaceMaskProviderConfig,
  type FaceMaskProviderConfig,
} from "./config";
import {
  FaceMaskSidecarClient,
  FaceMaskSidecarError,
} from "./sidecarClient";

export type FaceMaskProviderInput = {
  base64: string;
  requestId: string;
  mimeType: "image/jpeg";
};

export type FaceMaskProviderResult = {
  masked: boolean;
  imageBase64?: string;
  facesDetected: number;
  processingMs: number;
  width?: number;
  height?: number;
};

export type FaceMaskProvider = {
  ensureReady: () => Promise<void>;
  mask: (input: FaceMaskProviderInput) => Promise<FaceMaskProviderResult>;
};

const createSwiftProvider = (): FaceMaskProvider => ({
  ensureReady: () => removeFaceImageService.ensureReady(),
  mask: async (input) => {
    const result = await removeFaceImageService.maskImage({
      base64: input.base64,
      mimeType: input.mimeType,
      requestId: input.requestId,
    });
    return {
      // Swiftの画像モードは顔0件でも再エンコードしたJPEGを返す。
      // 「白抜きが必要だったか」はfacesDetectedで判定する。
      masked: result.facesDetected > 0,
      imageBase64: result.base64,
      facesDetected: result.facesDetected,
      processingMs: result.processingMs,
      width: result.width,
      height: result.height,
    };
  },
});

const createSidecarProvider = (
  config: FaceMaskProviderConfig,
): FaceMaskProvider => {
  const client = new FaceMaskSidecarClient(
    config.sidecarUrl,
    config.sidecarToken,
    config.sidecarTimeoutMs,
  );

  return {
    ensureReady: async () => {
      if (!(await client.health())) {
        throw new FaceMaskSidecarError(
          "SIDECAR_UNAVAILABLE",
          "face-mask sidecar is not available",
        );
      }
    },
    mask: async (input) => {
      const result = await client.mask({
        base64: input.base64,
        requestId: input.requestId,
        upperArchInset: config.upperArchInset,
        jpegQuality: config.jpegQuality,
      });
      return {
        masked: result.masked,
        imageBase64: result.imageBase64,
        facesDetected: result.facesDetected,
        processingMs: result.processingMs,
        width: result.width,
        height: result.height,
      };
    },
  };
};

export const createFaceMaskProvider = (
  config: FaceMaskProviderConfig = loadFaceMaskProviderConfig(),
): FaceMaskProvider =>
  config.provider === "swift"
    ? createSwiftProvider()
    : createSidecarProvider(config);

export const faceMaskProviderConfig = loadFaceMaskProviderConfig();

export const faceMaskProvider: FaceMaskProvider = createFaceMaskProvider(
  faceMaskProviderConfig,
);
