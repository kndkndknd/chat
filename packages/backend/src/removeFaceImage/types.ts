export type RemoveFaceImageInput = {
  base64: string;
  mimeType: "image/jpeg";
  requestId?: string;
  minConfidence?: number;
};

export type RemoveFaceImageResult = {
  requestId: string;
  base64: string;
  mimeType: "image/jpeg";
  width: number;
  height: number;
  facesDetected: number;
  processingMs: number;
  warnings: string[];
};

export type RemoveFaceImageStatus = {
  available: boolean;
  version?: string;
  protocolVersion?: number;
  reason?: string;
};

export type ChatSnapshot = {
  base64: string;
  mimeType: "image/jpeg";
  timestamp?: number;
};
