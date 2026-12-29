import { noiseCancelEmit } from "../socket/ioEmit";
import { clientState } from "../state";

/**
 * NOISECANCEL の単純トグル。
 *
 * target 指定あり: そのクライアントだけ反転する。
 * target 指定なし: 全クライアントを同じ状態へ揃える。
 *   - 全員 ON なら全員 OFF
 *   - 1 台でも OFF なら全員 ON
 */
export const noiseCancel = (target?: string) => {
  if (target) {
    const client = clientState.client[target];
    if (!client) return;
    const bool = !client.noiseCancel;
    client.noiseCancel = bool;
    noiseCancelEmit(bool, target);
    return;
  }

  const clients = Object.values(clientState.client);
  if (clients.length === 0) return;

  const bool = !clients.every((client) => client.noiseCancel);
  clients.forEach((client) => {
    client.noiseCancel = bool;
  });
  noiseCancelEmit(bool);
};
