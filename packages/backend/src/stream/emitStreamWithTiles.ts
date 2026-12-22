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

// 音声を含むチャンクを宛先へ送出し、必要なら project 端末へ TILE 情報を付与する。
// - 宛先が project 端末: 音声+TILE+次フレーム要求を 1 メッセージで送る
// - 宛先が非 project 端末: 通常チャンクを送り、project 端末には画像のみ mirror
export const emitStreamWithTiles = (
  source: string,
  chunk: Record<string, any>,
  targetId: string,
  emit: (payload: any, targetId: string) => void,
): void => {
  if (targetId === "") return;
  const tileEnabled =
    streamState.tile || streamState.floating || isProjectMode();
  const projectionIds = tileTargetIds();

  if (!tileEnabled || projectionIds.length === 0) {
    emit(chunk, targetId);
    return;
  }

  const meta = tileMeta(source, chunk.from ?? chunk.id);
  const targetIsProject = projectionIds.includes(targetId);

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
};
