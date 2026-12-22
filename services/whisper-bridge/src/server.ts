import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { startBridge } from "./bridge.js";
import { loadBridgeConfig } from "./config.js";

// リポジトリ直下の .env を backend と共有する（存在時のみ）。
dotenv.config({
  path: fileURLToPath(new URL("../../../.env", import.meta.url)),
});

const config = loadBridgeConfig();
console.log("[whisper-bridge] whisper-server:", config.whisperServerUrl);
const bridge = startBridge(config);

const shutdown = (): void => {
  bridge.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
