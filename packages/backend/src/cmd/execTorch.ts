import { TorchCommand } from "../../../../types";
import { bpmState, clientState } from "../state";
import { stringEmit, torchCmdEmit } from "../socket/ioEmit";

const TORCH_NOT_SUPPORTED = "torch not supported";

const isTorchSupported = (id: string): boolean =>
  clientState.client[id]?.torchSupported === true;

const capableClientIds = (): string[] =>
  Object.keys(clientState.client).filter(isTorchSupported);

const applyTorchMode = (mode: "steady" | "blink", id: string): void => {
  const state = bpmState[id];
  if (!state) return;

  const nextType = mode === "steady" ? "STEADY" : "BLINK";
  // 同じモードを再実行した場合は消灯、別モードなら切り替える。
  if (state.TORCH.flag && state.TORCH.type === nextType) {
    state.TORCH.flag = false;
  } else {
    state.TORCH.flag = true;
    state.TORCH.type = nextType;
  }

  const cmd: TorchCommand = {
    mode: state.TORCH.flag ? mode : "off",
    bpm: state.bpm,
  };
  torchCmdEmit(cmd, id);
};

/**
 * STEADY / BLINK（TORCH は BLINK の別名）コマンド。
 * targets が未指定なら接続中の torch 対応端末すべてが対象。
 * 非対応端末は対象外とし、入力元に "torch not supported" を表示する。
 */
export const execTorch = (
  mode: "steady" | "blink",
  targets?: Array<string | undefined>,
  source?: string,
): void => {
  const requestedTargets =
    targets === undefined
      ? undefined
      : Array.from(
          new Set(
            targets.filter((id): id is string => typeof id === "string"),
          ),
        );

  let targetIds: string[];
  let unsupported = false;

  if (requestedTargets === undefined) {
    targetIds = capableClientIds();
    unsupported = targetIds.length === 0;
  } else {
    targetIds = requestedTargets.filter(isTorchSupported);
    unsupported = targetIds.length < requestedTargets.length;
  }

  if (unsupported && source !== undefined) {
    if (clientState.client[source] !== undefined) {
      stringEmit(TORCH_NOT_SUPPORTED, true, source);
    }
  }

  for (const id of targetIds) {
    applyTorchMode(mode, id);
  }
};

/** STOP / STOP ALL / INIT で全端末の torch を消灯する。 */
export const stopAllTorches = (): void => {
  for (const id of Object.keys(bpmState)) {
    const state = bpmState[id];
    if (!state?.TORCH) continue;

    const wasActive = state.TORCH.flag;
    state.TORCH.flag = false;

    if (wasActive || isTorchSupported(id)) {
      const cmd: TorchCommand = {
        mode: "off",
        bpm: state.bpm,
      };
      torchCmdEmit(cmd, id);
    }
  }
};
