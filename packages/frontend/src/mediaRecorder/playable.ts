import type { Recording } from "./recorder";

const METADATA_TIMEOUT_MS = 1500;

/**
 * 録画結果が空でなく、ブラウザでデコード可能なメタデータを持つか確認する。
 * DOM や URL.createObjectURL が無い環境 (単体テスト等) では空チェックのみ行う。
 */
export function isPlayableRecording(recording: Recording): Promise<boolean> {
  if (recording.blob.size === 0) return Promise.resolve(false);
  if (
    typeof document === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return Promise.resolve(true);
  }

  return new Promise<boolean>((resolve) => {
    const url = URL.createObjectURL(recording.blob);
    const video = document.createElement("video");
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("error", onError);
      try {
        video.removeAttribute("src");
        video.load();
      } catch {
        // cleanup 失敗は無視する
      }
      URL.revokeObjectURL(url);
      resolve(ok);
    };

    const onLoaded = () => finish(true);
    const onError = () => finish(false);

    video.addEventListener("loadedmetadata", onLoaded);
    video.addEventListener("error", onError);
    timer = setTimeout(() => finish(false), METADATA_TIMEOUT_MS);
    video.preload = "metadata";
    video.src = url;
  });
}
