/**
 * PLAYBACK の「いま再生中の絞り込み条件」。
 *
 * - recorderIndex: `PLAYBACK <client index>` で指定した録音端末
 * - recordIndex: faceDetect などが使う録音セッション
 *
 * フロントエンドは次チャンク要求で絞り込み条件を送らないため、
 * 開始時にサーバ側で覚えておき、継続要求へ引き継ぐ。
 * 同時に複数条件を再生することは想定しない（新しい指定で置き換える）。
 */
export type PlaybackFilter =
  | { kind: "recorderIndex"; index: number }
  | { kind: "recordIndex"; index: number };

let activeFilter: PlaybackFilter | null = null;

export const getPlaybackFilter = (): PlaybackFilter | null => activeFilter;

export const setPlaybackFilter = (filter: PlaybackFilter): void => {
  activeFilter = filter;
};

export const clearPlaybackFilter = (): void => {
  activeFilter = null;
};
