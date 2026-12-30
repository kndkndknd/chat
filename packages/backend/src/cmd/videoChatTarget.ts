import { clientState } from "../state";
import { stringEmit } from "../socket/ioEmit";
import { notTargetEmit } from "./notTargetEmit";
import {
  clearVideoChatRoleIndices,
  parseVideoChatLengthRange,
  parseVideoChatTargetFlag,
  requestResumeVideoChatIfPending,
  setVideoChatLengthRange,
  setVideoChatRoleIndices,
  setVideoChatTarget,
} from "../media/videoChat";
import { parseChatIndexList } from "../stream/chatRole";

const formatLengthSec = (ms: number): string =>
  String(Number((ms / 1000).toFixed(3)));

/**
 * VIDEOCHAT TRUE / FALSE / <min>-<max> コマンド。
 * <min>-<max> (秒) はグローバルな録画長のランダム範囲を変更する。
 * TRUE / FALSE は targetIds 未指定なら入力端末 (source) だけを、指定時は
 * 番号で選んだ端末だけを VIDEOCHAT の中継対象に追加 / 除外する。
 * 引数なしの VIDEOCHAT はグローバルなループのトグルとして execEnter 側で処理する。
 */
export const videoChatTargetCommand = (
  args: string[] = [],
  targetIds?: Array<string | undefined>,
  source?: string,
): void => {
  const first = args[0]?.trim().toUpperCase();

  if (targetIds === undefined && (first === "IN" || first === "OUT")) {
    const role = first === "IN" ? "in" : "out";
    const raw = args.slice(1).join(" ").trim();
    if (raw.toUpperCase() === "ALL") {
      clearVideoChatRoleIndices(role);
      if (source !== undefined) {
        notTargetEmit(source, Object.keys(clientState.client));
        stringEmit(`VIDEOCHAT ${first}: ALL`, true, source);
      }
      requestResumeVideoChatIfPending();
      return;
    }
    const indices = parseChatIndexList(raw);
    if (indices === null) {
      if (source !== undefined) {
        stringEmit(`VIDEOCHAT ${first}: invalid index list`, true, source);
      }
      return;
    }
    setVideoChatRoleIndices(role, indices);
    if (source !== undefined) {
      notTargetEmit(source, Object.keys(clientState.client));
      stringEmit(
        `VIDEOCHAT ${first}: ${indices.join(",")}`,
        true,
        source,
      );
    }
    requestResumeVideoChatIfPending();
    return;
  }

  if (targetIds === undefined && first === "ALL") {
    clearVideoChatRoleIndices();
    if (source !== undefined) {
      notTargetEmit(source, Object.keys(clientState.client));
      stringEmit("VIDEOCHAT: ALL", true, source);
    }
    requestResumeVideoChatIfPending();
    return;
  }

  const lengthRange = parseVideoChatLengthRange(args[0]);
  if (lengthRange !== undefined) {
    // 範囲は全端末共通の設定なので番号指定は受け付けない。
    if (targetIds !== undefined) {
      if (source !== undefined) {
        stringEmit(`VIDEOCHAT: invalid argument ${args[0]}`, true, source);
      }
      return;
    }
    if (!lengthRange.ok) {
      if (source !== undefined) {
        stringEmit(
          lengthRange.reason === "min>max"
            ? "VIDEOCHAT: min > max"
            : `VIDEOCHAT: invalid argument ${args[0]}`,
          true,
          source,
        );
      }
      return;
    }
    setVideoChatLengthRange(lengthRange.minMs, lengthRange.maxMs);
    if (source !== undefined) {
      // 入力文字列は全端末へ配信されるため、通知先以外の端末に残った文字列を消す。
      notTargetEmit(source, Object.keys(clientState.client));
      stringEmit(
        `VIDEOCHAT LENGTH: ${formatLengthSec(lengthRange.minMs)}-${formatLengthSec(lengthRange.maxMs)}s`,
        true,
        source,
      );
    }
    return;
  }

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
    requestResumeVideoChatIfPending();
  }
};
