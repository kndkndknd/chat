import { clientState, streamState } from "../state";
import { tileMeta } from "../clientSetting/tileLayout";
import { isProjectClient, isProjectMode } from "../project/projectMode";

const activeProjectClientIds = (): string[] =>
  Object.keys(clientState.client).filter((id) =>
    isProjectClient(clientState.client[id]),
  );

// プロジェクトモード中は全 project 端末へミラーする。
// 既存 TILE モード（project モード OFF）は従来どおり先頭の 1 台のみ。
const tileTargetIds = (): string[] => {
  const ids = activeProjectClientIds();
  if (isProjectMode()) return ids;
  return ids.length > 0 ? [ids[0]] : [];
};


// 全画面用ミラーの候補: 接続中で stream 有効な非 project 端末。
const activeNonProjectStreamClientIds = (): string[] =>
  clientState.streamClient.filter((id) => {
    const client = clientState.client[id];
    return (
      client !== undefined &&
      client.stream === true &&
      !isProjectClient(client)
    );
  });

// チャンクごとにランダムな非 project 端末を選ぶ。
// 送信元は優先的に除外し、他に候補が無ければ送信元も候補に含める。
const pickupFullscreenMirrorTarget = (
  originId?: string,
  recipientFilter?: (id: string) => boolean,
): string => {
  const candidates = activeNonProjectStreamClientIds().filter(
    (id) => recipientFilter === undefined || recipientFilter(id),
  );
  if (candidates.length === 0) return "";
  const excludingOrigin =
    originId !== undefined
      ? candidates.filter((id) => id !== originId)
      : candidates;
  const pool = excludingOrigin.length > 0 ? excludingOrigin : candidates;
  return pool[Math.floor(Math.random() * pool.length)];
};

// 音声を含むチャンクを宛先へ送出し、必要なら project 端末へ TILE 情報を付与する。
// - 宛先が project 端末: 音声+TILE+次フレーム要求を 1 メッセージで送る
// - 宛先が非 project 端末: 通常チャンクを送り、project 端末には画像のみ mirror
// - プロジェクトモード中に宛先が project 端末の場合、非 project 端末 1 台へも
//   画像のみの全画面 mirror を送る（音声・次フレーム要求は含めない）
export type EmitStreamWithTilesOptions = {
  // ミラー/タイルの追加宛先を絞り込む（CHAT OUT の適用など）。
  recipientFilter?: (id: string) => boolean;
};

export const emitStreamWithTiles = (
  source: string,
  chunk: Record<string, any>,
  targetId: string,
  emit: (payload: any, targetId: string) => void,
  options?: EmitStreamWithTilesOptions,
): void => {
  if (targetId === "") return;
  const tileEnabled =
    streamState.tile || streamState.floating || isProjectMode();
  const recipientFilter = options?.recipientFilter;
  const allProjectionIds = tileTargetIds();
  const projectionIds = allProjectionIds.filter(
    (id) => recipientFilter === undefined || recipientFilter(id),
  );

  if (!tileEnabled || allProjectionIds.length === 0) {
    emit(chunk, targetId);
    return;
  }

  const originId = chunk.from ?? chunk.id;
  const meta = tileMeta(source, originId);
  const targetIsProject = allProjectionIds.includes(targetId);

  if (targetIsProject) {
    emit({ ...chunk, ...meta, request: true }, targetId);
  } else {
    emit(chunk, targetId);
  }

  // 画像のみのミラー。音声データは含めない。
  const { audio: _audio, ...imageOnlyChunk } = chunk;
  const mirror = { ...imageOnlyChunk, ...meta, mirror: true };
  for (const id of projectionIds) {
    if (id === targetId && targetIsProject) continue;
    emit(mirror, id);
  }

  // 音声が project 側のとき、非 project 端末でも映像だけ全画面表示する。
  if (isProjectMode() && targetIsProject) {
    const fullscreenTargetId = pickupFullscreenMirrorTarget(
      originId,
      recipientFilter,
    );
    if (fullscreenTargetId !== "") {
      emit({ ...imageOnlyChunk, mirror: true }, fullscreenTargetId);
    }
  }
};
