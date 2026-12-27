import { clientState } from "../state";
import { stringEmit } from "../socket/ioEmit";
import { notTargetEmit } from "./notTargetEmit";
import {
  parseVideoChatTargetFlag,
  resumeVideoChatIfPending,
  setVideoChatTarget,
} from "../media/videoChat";

/**
 * VIDEOCHAT TRUE / VIDEOCHAT FALSE コマンド。
 * targetIds 未指定なら入力端末 (source) だけを、指定時は番号で選んだ端末だけを
 * VIDEOCHAT の中継対象に追加 / 除外する。
 * 引数なしの VIDEOCHAT はグローバルなループのトグルとして execEnter 側で処理する。
 */
export const videoChatTargetCommand = (
  args: string[] = [],
  targetIds?: Array<string | undefined>,
  source?: string,
): void => {
  const flag = parseVideoChatTargetFlag(args[0]);
  if (flag === undefined) {
    if (source !== undefined) {
      stringEmit(`VIDEOCHAT: invalid argument ${args[0]}`, true, source);
    }
    return;
  }

  const candidates =
    targetIds === undefined
      ? source === undefined
        ? []
        : [source]
      : Array.from(
          new Set(
            targetIds.filter((id): id is string => typeof id === "string"),
          ),
        );

  const applied = candidates.filter((id) => setVideoChatTarget(id, flag));
  if (applied.length === 0) {
    if (source !== undefined) {
      stringEmit("VIDEOCHAT: client is not registered", true, source);
    }
    return;
  }

  // 入力文字列は全端末へ配信されるため、通知先以外の端末に残った文字列を消す。
  const notify = source ?? applied[0];
  notTargetEmit(notify, Object.keys(clientState.client));
  stringEmit(`VIDEOCHAT TARGET ${flag ? "TRUE" : "FALSE"}`, true, notify);

  if (flag) {
    void resumeVideoChatIfPending().catch((err) => {
      console.error("[videoChat] failed to resume relay:", err);
    });
  }
};
