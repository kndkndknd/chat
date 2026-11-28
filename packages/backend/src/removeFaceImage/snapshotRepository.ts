import { chatsRedis } from "../redis/streamsRedis";
import { RemoveFaceImageError } from "./errors";
import type { ChatSnapshot } from "./types";

export const JPEG_DATA_URL_PREFIX = "data:image/jpeg;base64,";

/**
 * chats リストの最新エントリから、WebカメラのJPEG Data URLを取り出す。
 * 画像の本格デコードはSwift側で行い、ここでは形式とサイズだけ検証する。
 */
export const getLatestChatSnapshot = async (
  maxBase64Bytes: number,
): Promise<ChatSnapshot> => {
  const latest = await chatsRedis.peekLatest();
  if (!latest) {
    throw new RemoveFaceImageError(
      "SNAPSHOT_NOT_FOUND",
      "no chat snapshot is available",
    );
  }

  const video = latest.video;
  if (typeof video !== "string" || video.length === 0) {
    throw new RemoveFaceImageError(
      "SNAPSHOT_INVALID",
      "the latest chat entry has no video data",
    );
  }
  if (!video.startsWith(JPEG_DATA_URL_PREFIX)) {
    throw new RemoveFaceImageError(
      "SNAPSHOT_INVALID",
      "the latest chat video is not a JPEG data URL",
    );
  }

  const base64 = video.slice(JPEG_DATA_URL_PREFIX.length);
  if (base64.length === 0) {
    throw new RemoveFaceImageError(
      "SNAPSHOT_INVALID",
      "the latest chat video is empty",
    );
  }
  if (/[\r\n]/.test(base64)) {
    throw new RemoveFaceImageError(
      "SNAPSHOT_INVALID",
      "the latest chat video contains line breaks",
    );
  }
  if (Buffer.byteLength(base64, "utf8") > maxBase64Bytes) {
    throw new RemoveFaceImageError(
      "SNAPSHOT_TOO_LARGE",
      "the latest chat snapshot exceeds the size limit",
    );
  }

  return {
    base64,
    mimeType: "image/jpeg",
    timestamp:
      typeof latest.timestamp === "number" ? latest.timestamp : undefined,
  };
};
