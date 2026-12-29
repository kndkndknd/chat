import { streamState } from "../state";
import { getPlaybackFilter } from "./playbackFilter";
import { isProjectMode } from "../project/projectMode";

export type PlaybackRequest = {
  recordIndex?: number;
  recorderIndex?: number;
};

/**
 * `streamReqFromClient` の PLAYBACK 継続要求に適用する絞り込み条件を決める。
 *
 * フロントエンドは絞り込み条件を送らない（`source` のみ送る）ため、
 * サーバ側で覚えている activeFilter をそのまま使う。
 *
 * - 絞り込み無し: 従来どおり、要求に index が付いていれば recordIndex として扱う
 * - 絞り込みあり: target 外の端末からの遅延リクエストは無視する（null）
 *   - recordIndex: 明示 index が食い違う場合も無視する
 *   - recorderIndex: 明示 index は見ない（古いクライアントの残骸を無視）
 */
export const resolvePlaybackRequest = (
  clientId: string,
  requestedIndex?: number,
): PlaybackRequest | null => {
  const filter = getPlaybackFilter();
  if (filter === null) {
    return { recordIndex: requestedIndex };
  }

  // 再生開始時に target を絞っている場合、古い端末からのリクエストを
  // 受け付けると別セッションが混ざるため無視する。target が空の場合は
  // 切断後のフォールバックを許す。
  // プロジェクトモード中はサンプルレート側で宛先が切り替わるため、
  // メンバーシップ判定は execStream 側の側判定に委ねる。
  const targets = streamState.target.PLAYBACK ?? [];
  if (
    !isProjectMode() &&
    targets.length > 0 &&
    !targets.includes(clientId)
  ) {
    return null;
  }

  if (filter.kind === "recordIndex") {
    if (requestedIndex !== undefined && requestedIndex !== filter.index) {
      return null;
    }
    return { recordIndex: filter.index };
  }

  return { recorderIndex: filter.index };
};
