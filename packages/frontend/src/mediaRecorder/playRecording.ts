import { contextState, gainState } from "../state";
import { resolveVideoChatPlaybackRate } from "./playbackRate";

/**
 * サーバから受信した録画 Blob を再生する。
 * <video> 要素はデコード用のオフスクリーン要素として使うだけで、
 * 表示は #videoBufferCnvs（#cnvs の背面）へのフレーム描画、
 * 音声出力は createMediaElementSource で contextState.audioContext（chatGain 経由）へ
 * 接続することで賄う。
 */
export type PlaybackHandle = {
  stop: () => void;
};

/**
 * 再生サンプルレート（SAMPLERATE コマンドの VIDEOCHAT 値）に応じて
 * 再生速度と音程追従を設定する。1 倍速の場合は既定値のままにする。
 */
export const applyPlaybackRate = (
  video: HTMLVideoElement,
  sampleRate?: number,
): void => {
  const playbackRate = resolveVideoChatPlaybackRate(sampleRate);
  if (playbackRate === 1) return;

  try {
    video.playbackRate = playbackRate;
  } catch (err) {
    console.warn("[playRecording] failed to set playbackRate:", err);
    try {
      video.playbackRate = 1;
    } catch {
      // 1 倍速に戻せない場合は既定値のまま再生する
    }
    return;
  }

  try {
    video.preservesPitch = false;
    const legacyVideo = video as HTMLVideoElement & {
      webkitPreservesPitch?: boolean;
      mozPreservesPitch?: boolean;
    };
    legacyVideo.webkitPreservesPitch = false;
    legacyVideo.mozPreservesPitch = false;
  } catch (err) {
    console.warn("[playRecording] failed to disable pitch preservation:", err);
  }
};

export function playRecording(data: {
  container: string;
  mimeType: string;
  blob: ArrayBuffer;
  sampleRate?: number;
}): PlaybackHandle | null {
  const canvas = document.getElementById(
    "videoBufferCnvs",
  ) as HTMLCanvasElement | null;
  if (!canvas) {
    console.error("[playRecording] videoBufferCnvs element not found");
    return null;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    console.error("[playRecording] 2d context not available");
    return null;
  }

  const blob = new Blob([data.blob], { type: data.mimeType });
  const url = URL.createObjectURL(blob);

  const video = document.createElement("video");
  video.src = url;
  // src 設定時のロードで playbackRate が既定値 (1) にリセットされるため、
  // playbackRate の適用は必ず src 代入後に行う。
  applyPlaybackRate(video, data.sampleRate);
  // <video> を muted にすると Chrome では MediaElementAudioSourceNode の出力も
  // 無音になるためミュートしない。createMediaElementSource により要素の直接出力は
  // 抑止されるので、WebAudio 経由の二重再生にはならない。

  const source = contextState.audioContext!.createMediaElementSource(video);
  source.connect(gainState.chatGain!);

  let rafId: number | null = null;
  let finished = false;

  const drawFrame = () => {
    // cleanup 済みなら再スケジュールしない (実行中に cleanup された場合の保険)。
    if (finished) return;
    const aspect = video.videoWidth / video.videoHeight;
    const targetAspect = window.innerWidth / window.innerHeight;
    const width = aspect > targetAspect ? window.innerWidth : window.innerHeight * aspect;
    const height = aspect > targetAspect ? window.innerWidth / aspect : window.innerHeight;
    const x = window.innerWidth / 2 - width / 2;
    const y = window.innerHeight / 2 - height / 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(video, x, y, width, height);
    rafId = requestAnimationFrame(drawFrame);
  };

  const cleanup = () => {
    if (finished) return;
    finished = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    source.disconnect();
    try {
      video.pause();
    } catch {
      // pause 失敗は無視する
    }
    URL.revokeObjectURL(url);
    // 再生が終了 (ended / error) したら #videoBufferCnvs の描画内容を消す。
    // #cnvs 上の文字・画像は消さない。
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  const startDraw = () => {
    if (finished || rafId !== null) return;
    rafId = requestAnimationFrame(drawFrame);
  };

  video.addEventListener("loadedmetadata", startDraw);
  video.addEventListener("ended", cleanup);
  video.addEventListener("error", cleanup);
  video.play().catch((err) => {
    // 音声付き自動再生がブロックされた場合の映像フォールバック。
    // muted にすると MediaElementAudioSourceNode 経由の音声も無音になるため、
    // ここでは音声を再生できないことをログに残す。
    console.warn("[playRecording] audio playback blocked; retrying muted:", err);
    video.muted = true;
    video.play().catch((e) => {
      console.error("[playRecording] play failed:", e);
      // 再生できないまま RAF / ObjectURL / AudioNode を残さない。
      cleanup();
    });
  });

  return { stop: cleanup };
}
