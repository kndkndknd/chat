import { chatRoleState, socketState } from "../state";
import type { SocketFacade } from "../socket/SocketFacade";
import { chatReq } from "./chatReq";

/**
 * CHAT の次入力要求。IN に含まれる端末は既存どおり自分から入力送信を始め、
 * IN に含まれない端末はサーバへ入力端末の選定を依頼する。
 */
export const requestChatInput = (socket?: SocketFacade | null): void => {
  const target = socket ?? socketState.socket;
  if (chatRoleState.in) {
    chatReq(String(target?.id || socketState.socketId));
  } else {
    target?.emit("chatInputRequestFromClient");
  }
};
