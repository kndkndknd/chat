// 現在UPLOAD中のストリーム名。プロセス内のみで保持する。
const activeUploads = new Set<string>();

/**
 * UPLOAD開始を記録する。
 * 同じストリームが既にUPLOAD中の場合は false を返す。
 */
export const beginUpload = (streamName: string): boolean => {
  if (activeUploads.has(streamName)) return false;
  activeUploads.add(streamName);
  return true;
};

export const endUpload = (streamName: string): void => {
  activeUploads.delete(streamName);
};

export const isUploading = (streamName: string): boolean =>
  activeUploads.has(streamName);

export const getUploadingStreams = (): string[] => [...activeUploads];
