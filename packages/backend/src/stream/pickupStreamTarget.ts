import { streamState, clientState } from "../state";
import {
  filterClientIdsBySide,
  isClientOnSide,
  type ProjectSide,
} from "../project/projectMode";
import {
  getChatRoleIndices,
  isChatRoleConfigured,
  type ChatRole,
} from "./chatRole";

export type StreamTargetPickupOptions = {
  // プロジェクトモード時の許容側。undefined は制約なし。
  side?: ProjectSide;
  // CHAT の入力/出力ロール。設定時は対応する index の端末だけを候補にする。
  chatRole?: ChatRole;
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
  const chatRole = stream === "CHAT" ? options?.chatRole : undefined;

  // CHAT IN/OUT が設定されている場合は、その index の有効端末だけを候補にする。
  // 候補が 0 件でも全端末へはフォールバックしない。
  if (chatRole !== undefined && isChatRoleConfigured(chatRole)) {
    const indices = getChatRoleIndices(chatRole);
    let candidates = filterBySide(activeStreamClients(), side).filter((id) =>
      indices.includes(clientState.client[id].index),
    );
    if (chatRole === "out" && from !== undefined) {
      const excludingFrom = candidates.filter((id) => id !== from);
      if (excludingFrom.length > 0) candidates = excludingFrom;
    }
    return pickRandom(candidates);
  }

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

export const pickupChatInputTarget = (options?: {
  side?: ProjectSide;
}): string =>
  pickupStreamTarget("CHAT", undefined, { ...options, chatRole: "in" });

export const pickupChatOutputTarget = (
  from?: string,
  options?: { side?: ProjectSide },
): string =>
  pickupStreamTarget("CHAT", from, { ...options, chatRole: "out" });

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
