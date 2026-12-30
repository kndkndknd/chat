import { clientState, streamState } from "../state";
import { ioState } from "../state/states/ioState";

export type ChatRole = "in" | "out";

/**
 * "0,1,3" のようなカンマ区切りの端末インデックスを数値配列にする。
 * 空要素・負数・非数値・小数は不正として null を返す。重複は除去する。
 */
export const parseChatIndexList = (raw: string): number[] | null => {
  const tokens = raw.split(",").map((token) => token.trim());
  if (tokens.length === 0 || tokens.some((token) => !/^\d+$/.test(token))) {
    return null;
  }
  const indices = tokens.map((token) => Number(token));
  if (indices.some((n) => !Number.isSafeInteger(n))) return null;
  return [...new Set(indices)];
};

export const getChatRoleIndices = (role: ChatRole): number[] => {
  const list = role === "in" ? streamState.chatIn : streamState.chatOut;
  return Array.isArray(list) ? list : [];
};

export const isChatRoleConfigured = (role: ChatRole): boolean =>
  getChatRoleIndices(role).length > 0;

export const isClientInChatRole = (id: string, role: ChatRole): boolean => {
  const indices = getChatRoleIndices(role);
  if (indices.length === 0) return true;
  const client = clientState.client[id];
  return client !== undefined && indices.includes(client.index);
};

export const isChatOutputRecipient = (id: string): boolean =>
  !isChatRoleConfigured("out") || isClientInChatRole(id, "out");

export const emitChatRoleToClient = (id: string): void => {
  if (clientState.client[id] === undefined) return;
  ioState?.io?.to(id).emit("chatRoleFromServer", {
    in: isClientInChatRole(id, "in"),
    out: isClientInChatRole(id, "out"),
  });
};

export const broadcastChatRoles = (): void => {
  Object.keys(clientState.client).forEach((id) => emitChatRoleToClient(id));
};
