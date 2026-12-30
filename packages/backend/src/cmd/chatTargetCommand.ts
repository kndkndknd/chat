import { streamState } from "../state";
import { stringEmit } from "../socket/ioEmit";
import { broadcastChatRoles, parseChatIndexList } from "../stream/chatRole";

export type ChatTargetRole = "IN" | "OUT";

export const setChatTargetIndices = (
  role: ChatTargetRole,
  raw: string | undefined,
  source?: string,
): boolean => {
  const key = role === "IN" ? "chatIn" : "chatOut";
  if (raw === undefined || raw.trim() === "") {
    stringEmit(`CHAT ${role}: invalid index list`, true, source);
    return false;
  }
  if (raw.trim().toUpperCase() === "ALL") {
    streamState[key] = [];
    stringEmit(`CHAT ${role}: ALL`, true, source);
    broadcastChatRoles();
    return true;
  }
  const indices = parseChatIndexList(raw);
  if (indices === null) {
    stringEmit(`CHAT ${role}: invalid index list`, true, source);
    return false;
  }
  streamState[key] = indices;
  stringEmit(`CHAT ${role}: ${indices.join(",")}`, true, source);
  broadcastChatRoles();
  return true;
};

export const clearChatTargets = (source?: string): void => {
  streamState.chatIn = [];
  streamState.chatOut = [];
  stringEmit("CHAT: ALL", true, source);
  broadcastChatRoles();
};
