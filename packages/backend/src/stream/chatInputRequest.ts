import { currentState } from "../state";
import { chatReqEmit } from "../socket/ioEmit";
import { routingSideForSampleRate } from "../project/projectMode";
import { resolveEffectiveSampleRate } from "./effectiveSampleRate";
import { pickupChatInputTarget } from "./pickupStreamTarget";

/**
 * OUT 端末が次の入力を要求したとき、IN 指定端末からランダムに選んで
 * chatReqFromServer を送る。
 */
export const handleChatInputRequest = (): string => {
  if (!currentState.stream.CHAT) return "";
  const effectiveSampleRate = resolveEffectiveSampleRate("CHAT");
  const side = routingSideForSampleRate(effectiveSampleRate);
  const targetId = pickupChatInputTarget({ side });
  if (targetId === "") return "";
  chatReqEmit(targetId);
  return targetId;
};
