import { randomUUID } from "crypto";
import type { Request, Response } from "express";
import { RemoveFaceImageError } from "./errors";
import { removeFaceImageConfig, removeFaceImageService } from "./index";
import { getLatestChatSnapshot } from "./snapshotRepository";
import type {
  ChatSnapshot,
  RemoveFaceImageInput,
  RemoveFaceImageResult,
} from "./types";

type FaceMaskDependencies = {
  maxBase64Bytes: number;
  getSnapshot: (maxBase64Bytes: number) => Promise<ChatSnapshot>;
  maskImage: (input: RemoveFaceImageInput) => Promise<RemoveFaceImageResult>;
};

const defaultDependencies: FaceMaskDependencies = {
  maxBase64Bytes: removeFaceImageConfig.maxBase64Bytes,
  getSnapshot: getLatestChatSnapshot,
  maskImage: (input) => removeFaceImageService.maskImage(input),
};

export const createFaceMaskHandler = (
  dependencies: FaceMaskDependencies = defaultDependencies,
) => async (req: Request, res: Response): Promise<void> => {
  let requestId: string = randomUUID();

  try {
    const body = req.body;
    if (
      body !== undefined &&
      (body === null || typeof body !== "object" || Array.isArray(body))
    ) {
      throw new RemoveFaceImageError(
        "INVALID_REQUEST",
        "request body must be a JSON object",
      );
    }

    const rawRequestId = (body as Record<string, unknown> | undefined)?.requestId;
    if (rawRequestId !== undefined) {
      if (
        typeof rawRequestId !== "string" ||
        rawRequestId.length === 0 ||
        rawRequestId.length > 128
      ) {
        throw new RemoveFaceImageError(
          "INVALID_REQUEST",
          "requestId must be between 1 and 128 characters",
        );
      }
      requestId = rawRequestId;
    }

    res.set("Cache-Control", "no-store");
    const snapshot = await dependencies.getSnapshot(dependencies.maxBase64Bytes);
    const result = await dependencies.maskImage({
      base64: snapshot.base64,
      mimeType: snapshot.mimeType,
      requestId,
    });

    res.status(200).json({
      ok: true,
      requestId: result.requestId,
      image: {
        mimeType: result.mimeType,
        base64: result.base64,
        width: result.width,
        height: result.height,
      },
      facesDetected: result.facesDetected,
      processingMs: result.processingMs,
      snapshotTimestamp: snapshot.timestamp,
    });
  } catch (error) {
    const known =
      error instanceof RemoveFaceImageError
        ? error
        : new RemoveFaceImageError(
            "INTERNAL_ERROR",
            "internal remove-faces error",
          );
    if (!(error instanceof RemoveFaceImageError)) {
      console.error(
        `[face-mask] requestId=${requestId} unexpected error`,
        error,
      );
    }
    if (!res.headersSent) {
      res.set("Cache-Control", "no-store");
      res.status(known.httpStatus).json({
        ok: false,
        requestId,
        error: {
          code: known.code,
          message: known.message,
        },
      });
    }
  }
};

export const faceMaskHandler = createFaceMaskHandler();
