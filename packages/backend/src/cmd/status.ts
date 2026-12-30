import { streamList } from "../data";
import {
  bpmState,
  clientState,
  cmdState,
  flagState,
  glitchState,
  sampleRateState,
  streamState,
} from "../state";
import { projectState } from "../state/states/projectState";
import { sttState } from "../state/states/sttState";
import { stringEmit } from "../socket/ioEmit";

export const STATUS_COMMANDS = [
  "CLIENT STATUS",
  "STREAM STATUS",
  "TOTAL STATUS",
] as const;

export type StatusCommand = (typeof STATUS_COMMANDS)[number];

export const isStatusCommand = (value: string): value is StatusCommand =>
  (STATUS_COMMANDS as readonly string[]).includes(value);

export type ClientStreamStatus = {
  stream: string;
  gridFlag: boolean | undefined;
  quantizeFlag: boolean | undefined;
};

export type ClientStatus = {
  id: string;
  index: number;
  stream: boolean;
  videoChatTarget: boolean;
  projection: boolean;
  facedetection: boolean;
  noiseCancel: boolean;
  stt: boolean;
  torchSupported: boolean;
  bpm: number | undefined;
  voice: boolean;
  streams: ClientStreamStatus[];
};

export type StreamStatus = {
  stream: string;
  sampleRate: number | undefined;
  randomRate: boolean | undefined;
  glitch: boolean | undefined;
  randomOrder: boolean | undefined;
  gridClients: number[];
};

export type GlobalStatus = {
  fadeIn: number;
  fadeOut: number;
  portament: number;
  voiceLang: string;
  clickFreq: number;
  mute: boolean;
  emoji: boolean;
  vosk: boolean;
  sttBridge: boolean;
  bufferSize: number;
  floating: boolean;
  tile: boolean;
  randomRateMode: string;
  project: boolean;
};

// WebSocket で配信する構造化ステータス。3つの STATUS コマンドの収集結果をまとめる。
export type StatusData = {
  clients: ClientStatus[];
  streams: StreamStatus[];
  global: GlobalStatus;
};

export type StatusSnapshot = StatusData & {
  revision: number;
  generatedAt: number;
};

// CHAT を先頭に、動的追加されたストリームも含めて重複を除く。
export const buildStatusStreams = (
  names: readonly string[] = streamList,
): string[] => Array.from(new Set(["CHAT", ...names]));

export const getStatusStreams = (): string[] => buildStatusStreams();

export const collectClientStatuses = (): ClientStatus[] => {
  const streams = getStatusStreams();
  return Object.keys(clientState.client)
    .map((id): ClientStatus => {
      const client = clientState.client[id];
      const clientBpm = bpmState[id];
      return {
        id,
        index: client.index,
        stream: client.stream === true,
        videoChatTarget: client.videoChatTarget === true,
        projection: client.projection === true,
        facedetection: client.facedetection === true,
        noiseCancel: client.noiseCancel === true,
        stt: sttState.enabledClients.has(id),
        torchSupported: client.torchSupported === true,
        bpm: clientBpm?.bpm,
        voice: cmdState.VOICE.includes(id),
        streams: streams.map((stream) => ({
          stream,
          gridFlag: clientBpm?.stream?.[stream]?.gridFlag,
          quantizeFlag: clientBpm?.stream?.[stream]?.quantizeFlag,
        })),
      };
    })
    .sort((a, b) => a.index - b.index || a.id.localeCompare(b.id));
};

export const collectStreamStatuses = (): StreamStatus[] => {
  const streams = getStatusStreams();
  const gridClientsByStream = new Map<string, Set<number>>();
  for (const stream of streams) {
    gridClientsByStream.set(stream, new Set());
  }

  for (const id of Object.keys(bpmState)) {
    const index = clientState.client[id]?.index;
    if (index === undefined) continue;
    const streamFlags = bpmState[id]?.stream;
    if (!streamFlags) continue;
    for (const stream of streams) {
      if (streamFlags[stream]?.gridFlag === true) {
        gridClientsByStream.get(stream)?.add(index);
      }
    }
  }

  return streams.map((stream): StreamStatus => ({
    stream,
    sampleRate: sampleRateState.sampleRate[stream],
    randomRate: sampleRateState.randomrate[stream],
    glitch: glitchState.glitch[stream],
    randomOrder: streamState.random[stream],
    gridClients: Array.from(gridClientsByStream.get(stream) ?? []).sort(
      (a, b) => a - b,
    ),
  }));
};

export const collectGlobalStatus = (): GlobalStatus => ({
  fadeIn: cmdState.FADE.IN,
  fadeOut: cmdState.FADE.OUT,
  portament: cmdState.PORTAMENT,
  voiceLang: cmdState.voiceLang,
  clickFreq: cmdState.CLICKFREQ,
  mute: flagState.mute === true,
  emoji: flagState.emoji === true,
  vosk: flagState.vosk === true,
  sttBridge: sttState.bridgeClientId !== null,
  bufferSize: streamState.basisBufferSize,
  floating: streamState.floating === true,
  tile: streamState.tile === true,
  randomRateMode: sampleRateState.randomratemode,
  project: projectState.enabled === true,
});

export const collectStatusData = (): StatusData => ({
  clients: collectClientStatuses(),
  streams: collectStreamStatuses(),
  global: collectGlobalStatus(),
});

const toBit = (value: boolean): string => (value ? "1" : "0");

const toFlag = (value: boolean | undefined): string =>
  value === undefined ? "-" : toBit(value);

const toOnOff = (value: boolean): string => (value ? "ON" : "OFF");

export const formatClientStatus = (
  clients: ClientStatus[] = collectClientStatuses(),
): string => {
  const lines = ["CLIENT STATUS"];
  if (clients.length === 0) {
    lines.push("CLIENT: none");
    return lines.join("\n");
  }

  for (const client of clients) {
    lines.push(
      `[${client.index}] stream=${toBit(client.stream)} proj=${toBit(
        client.projection,
      )} face=${toBit(client.facedetection)} nc=${toBit(
        client.noiseCancel,
      )} stt=${toBit(client.stt)} torch=${toBit(
        client.torchSupported,
      )} bpm=${client.bpm ?? "-"} voice=${toBit(
        client.voice,
      )} videochat=${toBit(client.videoChatTarget)}`,
    );
    const streamText = client.streams
      .map(
        (item) =>
          `${item.stream} G=${toFlag(item.gridFlag)} Q=${toFlag(
            item.quantizeFlag,
          )}`,
      )
      .join(" | ");
    lines.push(streamText.length > 0 ? `STREAMS ${streamText}` : "STREAMS -");
  }

  return lines.join("\n");
};

export const formatStreamStatus = (
  streams: StreamStatus[] = collectStreamStatuses(),
): string => {
  const lines = ["STREAM STATUS"];
  if (streams.length === 0) {
    lines.push("STREAM: none");
    return lines.join("\n");
  }

  for (const status of streams) {
    const grid =
      status.gridClients.length > 0 ? status.gridClients.join(",") : "-";
    lines.push(
      `${status.stream} rate=${status.sampleRate ?? "-"} rateRnd=${toFlag(
        status.randomRate,
      )} glitch=${toFlag(status.glitch)} orderRnd=${toFlag(
        status.randomOrder,
      )} grid=${grid}`,
    );
  }

  return lines.join("\n");
};

export const formatTotalStatus = (
  status: GlobalStatus = collectGlobalStatus(),
): string => {
  return [
    "TOTAL STATUS",
    `FADE IN=${status.fadeIn} OUT=${status.fadeOut}`,
    `PORTAMENT=${status.portament}`,
    `VOICE_LANG=${status.voiceLang}`,
    `CLICKFREQ=${status.clickFreq}`,
    `MUTE=${toOnOff(status.mute)}`,
    `EMOJI=${toOnOff(status.emoji)}`,
    `VOSK=${toOnOff(status.vosk)}`,
    `STT_BRIDGE=${toOnOff(status.sttBridge)}`,
    `BUFFERSIZE=${status.bufferSize}`,
    `FLOATING=${toBit(status.floating)} TILE=${toBit(status.tile)}`,
    `RANDOMRATE_MODE=${status.randomRateMode}`,
    `PROJECT=${toOnOff(status.project)}`,
  ].join("\n");
};

export const buildStatusText = (command: StatusCommand): string => {
  switch (command) {
    case "CLIENT STATUS":
      return formatClientStatus();
    case "STREAM STATUS":
      return formatStreamStatus();
    case "TOTAL STATUS":
      return formatTotalStatus();
  }
};

export const runStatusCommand = (
  command: StatusCommand,
  sourceId: string,
): string => {
  const text = buildStatusText(command);
  stringEmit(text, false, sourceId, { align: "left" });
  return text;
};
