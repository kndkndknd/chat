import { clientState, streamState } from "../state";
import {
  pickupPaStreamTarget,
  pickupStreamTarget,
} from "./pickupStreamTarget";
import {
  isClientOnSide,
  type ProjectSide,
} from "../project/projectMode";

/**
 * ストリームの送出先を決める。
 * 明示 target は PA モードや target 配列より優先する。
 * 明示 target が切断済みの場合は、別端末へフォールバックせず空文字を返す。
 * プロジェクトモード中（side 指定あり）は閾値ルーティングを優先し、
 * 禁止側の明示 target / PA は許容側の候補へ再ルーティングする。
 */
export const resolveStreamTarget = (
  source: string,
  from?: string,
  target?: string,
  side?: ProjectSide,
): string => {
  const pickup = (): string => {
    if (side === undefined) {
      return from === undefined
        ? pickupStreamTarget(source)
        : pickupStreamTarget(source, from);
    }
    return from === undefined
      ? pickupStreamTarget(source, undefined, { side })
      : pickupStreamTarget(source, from, { side });
  };

  if (target !== undefined && target !== "") {
    if (clientState.client[target]?.stream !== true) {
      console.warn(`[execStream] target is not active: ${target}`);
      return "";
    }
    if (
      side !== undefined &&
      !isClientOnSide(target, side, clientState.client)
    ) {
      return pickup();
    }
    return target;
  }

  if (streamState.pa[source]) {
    if (side === undefined) return pickupPaStreamTarget();
    const paTarget = pickupPaStreamTarget({ side });
    return paTarget !== "" ? paTarget : pickup();
  }

  return pickup();
};
