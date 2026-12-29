import WebSocket from "ws";
import type { BridgeConfig } from "./config.js";
import { startConfigServer } from "./configServer.js";
import { TranscriptionPipeline } from "./pipeline.js";
import { deserialize, serialize } from "./protocol.js";
import { createWhisperTranscriber } from "./transcriber.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

export type BridgeHandle = {
  stop: () => void;
};

export const startBridge = (config: BridgeConfig): BridgeHandle => {
  const runtime = config.runtime;
  const transcriber = createWhisperTranscriber({
    whisperServerUrl: config.whisperServerUrl,
    runtime,
    timeoutMs: config.inferenceTimeoutMs,
    ffmpegPath: config.ffmpegPath,
  });

  let currentSocket: WebSocket | null = null;
  let stopped = false;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const pipeline = new TranscriptionPipeline(
    (rawPcm, sampleRate) => transcriber(rawPcm, sampleRate),
    (clientId, text) => {
      if (currentSocket && currentSocket.readyState === WebSocket.OPEN) {
        currentSocket.send(
          serialize("sttResultFromClient", {
            clientId,
            text,
            t: Date.now(),
          }),
        );
      }
    },
  );

  const configServer = startConfigServer(config.configPort, runtime);
  if (configServer) {
    console.log(
      `[whisper-bridge] config WS: ws://127.0.0.1:${config.configPort}`,
    );
  }

  const handleServerMessage = (raw: string): void => {
    let message: { type: string; data: unknown };
    try {
      message = deserialize(raw);
    } catch {
      console.error("[whisper-bridge] invalid JSON from backend");
      return;
    }
    if (message.type !== "sttAudioFromServer") return;
    if (!isRecord(message.data)) return;
    const { clientId, audio, sampleRate } = message.data;
    if (typeof clientId !== "string" || clientId.length === 0) return;
    if (!(audio instanceof ArrayBuffer)) return;
    if (
      typeof sampleRate !== "number" ||
      !Number.isFinite(sampleRate) ||
      sampleRate <= 0
    ) {
      return;
    }
    pipeline.pushAudio(clientId, Buffer.from(audio), sampleRate);
  };

  const scheduleReconnect = (): void => {
    if (stopped || reconnectTimer !== null) return;
    const delay = Math.min(
      RECONNECT_BASE_MS * 2 ** reconnectAttempt,
      RECONNECT_MAX_MS,
    );
    reconnectAttempt++;
    console.log(
      `[whisper-bridge] reconnecting in ${delay}ms (attempt ${reconnectAttempt})`,
    );
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  };

  const connect = (): void => {
    if (stopped) return;
    console.log(`[whisper-bridge] connecting to ${config.backendWsUrl}`);
    const socket = new WebSocket(config.backendWsUrl, {
      rejectUnauthorized: !config.backendWsInsecureTls,
    });
    currentSocket = socket;

    socket.on("open", () => {
      if (currentSocket !== socket) return;
      reconnectAttempt = 0;
      console.log("[whisper-bridge] connected to backend");
      socket.send(
        serialize("connectFromClient", {
          clientMode: "sttBridge",
          urlPathName: "/stt",
          ...(config.bridgeToken ? { sttToken: config.bridgeToken } : {}),
        }),
      );
    });

    socket.on("message", (raw) => {
      if (currentSocket !== socket) return;
      handleServerMessage(raw.toString());
    });

    socket.on("error", (error) => {
      console.error("[whisper-bridge] ws error:", error.message);
    });

    socket.on("close", () => {
      if (currentSocket !== socket) return;
      currentSocket = null;
      if (!stopped) {
        console.warn("[whisper-bridge] disconnected from backend");
        scheduleReconnect();
      }
    });
  };

  connect();

  return {
    stop: () => {
      stopped = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      currentSocket?.close();
      currentSocket = null;
      configServer?.close();
    },
  };
};
