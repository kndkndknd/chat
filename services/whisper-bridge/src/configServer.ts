import { WebSocketServer } from "ws";
import type { RuntimeConfig } from "./config.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * プロトタイプ互換の runtime config メッセージを適用する。
 * 例: {"type":"config","language":"ja","temperature":0.8,"prompt":""}
 */
export const applyConfigMessage = (
  raw: string,
  runtime: RuntimeConfig,
): boolean => {
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!isRecord(message) || message.type !== "config") return false;
  let changed = false;
  if (typeof message.language === "string") {
    runtime.language = message.language;
    changed = true;
  }
  if (
    typeof message.temperature === "number" &&
    Number.isFinite(message.temperature)
  ) {
    runtime.temperature = message.temperature;
    changed = true;
  }
  if (typeof message.prompt === "string") {
    runtime.prompt = message.prompt;
    changed = true;
  }
  return changed;
};

/**
 * 実行中の language / temperature / prompt を変更するための
 * ローカル専用 (127.0.0.1) WS サーバー。port=0 で無効。
 */
export const startConfigServer = (
  port: number,
  runtime: RuntimeConfig,
): WebSocketServer | null => {
  if (!Number.isInteger(port) || port <= 0) return null;
  const wss = new WebSocketServer({ host: "127.0.0.1", port });
  wss.on("connection", (ws) => {
    ws.on("message", (raw) => {
      if (applyConfigMessage(raw.toString(), runtime)) {
        console.log("[whisper-bridge] config updated:", runtime);
      }
    });
  });
  wss.on("error", (error) => {
    console.error("[whisper-bridge] config server error:", error);
  });
  return wss;
};
