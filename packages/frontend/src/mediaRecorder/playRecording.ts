import { contextState, gainState } from "../state";
import {
  clearTile,
  drawTileFrame,
  type TilePosition,
} from "../canvasEvent/tile";
import { resolveVideoChatPlaybackRate } from "./playbackRate";

/**
 * サーバから受信した録画 Blob を再生する。
 * <video> 要素はデコード用のオフスクリーン要素として使うだけで、
 * 通常は #videoBufferCnvs（#cnvs の背面）へフレーム描画し、
 * TILE 指定時は drawTileFrame でタイルとして描画する。
 * 音声出力は createMediaElementSource で contextState.audioContext（chatGain 経由）へ
 * 接続することで賄う。audio: false の場合は音声を再生しない。
 */
export type PlaybackHandle = {
  stop: () => void;
};

export type PlaybackTile = {
  key: string;
  position: TilePosition;
};

export type PlaybackEndReason = "ended" | "error";

export type PlayRecordingData = {
  container: string;
  mimeType: string;
  blob: ArrayBuffer;
  sampleRate?: number;
  audio?: boolean;
  tile?: PlaybackTile;
  // 自然終了 ("ended") または再生エラー ("error") のときだけ呼ばれる。
  // stop() による中断では呼ばれない。
  onEnded?: (reason: PlaybackEndReason) => void;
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

export function playRecording(data: PlayRecordingData): PlaybackHandle | null {
  const tile = data.tile;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  if (!tile) {
    canvas = document.getElementById(
      "videoBufferCnvs",
    ) as HTMLCanvasElement | null;
    if (!canvas) {
      console.error("[playRecording] videoBufferCnvs element not found");
      return null;
    }
    ctx = canvas.getContext("2d");
    if (!ctx) {
      console.error("[playRecording] 2d context not available");
      return null;
    }
  }

  const blob = new Blob([data.blob], { type: data.mimeType });
  const url = URL.createObjectURL(blob);

  const video = document.createElement("video");
  video.src = url;
  // src 設定時のロードで playbackRate が既定値 (1) にリセットされるため、
  // playbackRate の適用は必ず src 代入後に行う。
  applyPlaybackRate(video, data.sampleRate);

  const audioEnabled = data.audio !== false;
  let source: MediaElementAudioSourceNode | null = null;
  if (audioEnabled) {
    // <video> を muted にすると Chrome では MediaElementAudioSourceNode の出力も
    // 無音になるためミュートしない。createMediaElementSource により要素の直接出力は
    // 抑止されるので、WebAudio 経由の二重再生にはならない。
    source = contextState.audioContext!.createMediaElementSource(video);
    source.connect(gainState.chatGain!);
  } else {
    // 映像のみ再生する場合は WebAudio へ接続せず、音声も出さない。
    video.muted = true;
  }

  let rafId: number | null = null;
  let finished = false;
  let endedNotified = false;

  const notifyEnded = (reason: PlaybackEndReason) => {
    if (endedNotified) return;
    endedNotified = true;
    try {
      data.onEnded?.(reason);
    } catch (err) {
      console.error("[playRecording] onEnded callback failed:", err);
    }
  };

  const drawFrame = () => {
    // cleanup 済みなら再スケジュールしない (実行中に cleanup された場合の保険)。
    if (finished) return;
    if (tile) {
      drawTileFrame(video, tile.position, tile.key);
    } else {
      const aspect = video.videoWidth / video.videoHeight;
      const targetAspect = window.innerWidth / window.innerHeight;
      const width = aspect > targetAspect ? window.innerWidth : window.innerHeight * aspect;
      const height = aspect > targetAspect ? window.innerWidth / aspect : window.innerHeight;
      const x = window.innerWidth / 2 - width / 2;
      const y = window.innerHeight / 2 - height / 2;
      ctx!.clearRect(0, 0, canvas!.width, canvas!.height);
      ctx!.drawImage(video, x, y, width, height);
    }
    rafId = requestAnimationFrame(drawFrame);
  };

  const cleanup = (reason?: PlaybackEndReason) => {
    if (finished) return;
    finished = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    source?.disconnect();
    try {
      video.pause();
    } catch {
      // pause 失敗は無視する
    }
    URL.revokeObjectURL(url);
    if (tile) {
      clearTile(tile.key);
    } else {
      // 再生が終了 (ended / error) したら #videoBufferCnvs の描画内容を消す。
      // #cnvs 上の文字・画像は消さない。
      ctx!.clearRect(0, 0, canvas!.width, canvas!.height);
    }
    if (reason !== undefined) notifyEnded(reason);
  };

  const startDraw = () => {
    if (finished || rafId !== null) return;
    rafId = requestAnimationFrame(drawFrame);
  };

  video.addEventListener("loadedmetadata", startDraw);
  video.addEventListener("ended", () => cleanup("ended"));
  video.addEventListener("error", () => cleanup("error"));
  video.play().catch((err) => {
    // stop() 後に play() が reject しても再生を再開しない。
    if (finished) return;
    // 音声付き自動再生がブロックされた場合の映像フォールバック。
    // muted にすると MediaElementAudioSourceNode 経由の音声も無音になるため、
    // ここでは音声を再生できないことをログに残す。
    console.warn(
      audioEnabled
        ? "[playRecording] audio playback blocked; retrying muted:"
        : "[playRecording] video playback blocked; retrying muted:",
      err,
    );
    video.muted = true;
    video.play().catch((e) => {
      if (finished) return;
      console.error("[playRecording] play failed:", e);
      // 再生できないまま RAF / ObjectURL / AudioNode を残さない。
      cleanup("error");
    });
  });

  return { stop: () => cleanup() };
}
