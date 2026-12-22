import { streamState, clientState } from "../state";
import {
  filterClientIdsBySide,
  isClientOnSide,
  type ProjectSide,
} from "../project/projectMode";

export type StreamTargetPickupOptions = {
  // プロジェクトモード時の許容側。undefined は制約なし。
  side?: ProjectSide;
};

const isActiveStreamClient = (id: string): boolean =>
  clientState.client[id]?.stream === true;

const activeStreamClients = (): string[] =>
  clientState.streamClient.filter(isActiveStreamClient);

const activeTargets = (stream: string): string[] =>
  (streamState.target[stream] ?? []).filter(isActiveStreamClient);

const pickRandom = (arr: string[]): string =>
  arr.length > 0 ? arr[Math.floor(Math.random() * arr.length)] : "";

const filterBySide = (
  ids: string[],
  side: ProjectSide | undefined,
): string[] =>
  side === undefined
    ? ids
    : filterClientIdsBySide(ids, side, clientState.client);

export const pickupStreamTarget = (
  stream: string,
  from?: string,
  options?: StreamTargetPickupOptions,
): string => {
  const side = options?.side;
  let targetArr = filterBySide(activeTargets(stream), side);
  if (stream === "CHAT" && from !== undefined) {
    targetArr = targetArr.filter((id) => id !== from);
  }

  if (targetArr.length > 0) {
    if (targetArr.length === 1) return targetArr[0];
    return pickRandom(targetArr);
  }

  // 明示的な from が有効なら、対象が空になった場合はそれを優先する。
  if (
    from !== undefined &&
    isActiveStreamClient(from) &&
    (side === undefined ||
      isClientOnSide(from, side, clientState.client))
  ) {
    return from;
  }

  // プロジェクトモード中は許容側の候補のみ。反対側へはフォールバックしない。
  return pickRandom(filterBySide(activeStreamClients(), side));
};

export const pickupPaStreamTarget = (
  options?: StreamTargetPickupOptions,
): string => {
  const side = options?.side;
  return pickRandom(
    filterBySide(
      clientState.paStreamClient.filter(isActiveStreamClient),
      side,
    ),
  );
};
