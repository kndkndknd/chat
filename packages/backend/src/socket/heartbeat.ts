// WebSocket の死活監視。ブラウザは WebSocket の ping に自動で pong を返すため、
// pong が返らない接続を terminate して close ハンドラ（通話終了・state 削除）を
// 確実に走らせる。

import type WebSocket from "ws";

export const WS_HEARTBEAT_INTERVAL_MS = 30_000;

export type HeartbeatSocket = WebSocket & { isAlive?: boolean };

export const markSocketAlive = (ws: WebSocket): void => {
  (ws as HeartbeatSocket).isAlive = true;
};

export const startWebSocketHeartbeat = (
  wss: { clients: Iterable<WebSocket> },
  intervalMs = WS_HEARTBEAT_INTERVAL_MS,
): ReturnType<typeof setInterval> => {
  const timer = setInterval(() => {
    for (const client of wss.clients) {
      const socket = client as HeartbeatSocket;
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      try {
        socket.ping();
      } catch (error) {
        console.warn("[ws] ping failed:", error);
      }
    }
  }, intervalMs);

  // テストや終了処理を妨げないようにする。Node 以外のタイマーでも安全に呼べる。
  (timer as { unref?: () => void }).unref?.();
  return timer;
};
