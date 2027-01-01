import WebSocket, { WebSocketServer } from "ws";
import * as Https from "https";
import * as Http from "http";

import { buffStateType, gainStateType } from "../../../../types";
import { currentState, flagState, clientState, cmdState } from "../state";
import {
  isChatData,
  isConnectData,
  isFaceDetectData,
  isFaceDetectStatusData,
  isGainData,
  isMediaUploadData,
  isIceCandidate,
  isRecord,
  isRelayRegisterData,
  isResizeData,
  isSdpDescription,
  isSttAudioData,
  isSttResultData,
  isSttToggleData,
  isStreamReqData,
  isVideoChatTab5UploadData,
  isVideoChatUploadData,
  isVideoPlaybackEndData,
  isVideoRecordDoneData,
  isVideoRecordUploadData,
  isWholeData,
  isWorkletData,
} from "./validateMessage";
import { chatReceive } from "../stream/chatReceive";
import { charProcess } from "../cmd/charProcess";
import { execStream } from "../stream/execStream";
import { resolvePlaybackRequest } from "../stream/resolvePlaybackRequest";
import { ioState } from "../state/states/ioState";
import {
  connectFromClient,
  updateClientSize,
} from "../clientSetting/connectFromClient";
import { removeClientState } from "../clientSetting/disconnectFromClient";
import { emitClientSettings } from "../clientSetting/clientSettingsEmit";
import { countersRedis } from "../redis/streamsRedis";
import { broadcastFaceDetectStreams } from "../stream/faceDetectStreams";
import { branchFaceExpression } from "../scenario/faceExpressionBranch";
import {
  receiveFaceDetectStatus,
  resetFaceDetectFailures,
} from "../scenario/faceDetectOwnership";
import { workletBufferFromClient } from "../stream/audioWorklet/workletBufferFromClient";
import { mediaUploadFromClient } from "../media/mediaUploadFromClient";
import {
  handleVideoChatTab5Upload,
  handleVideoChatUpload,
} from "../media/videoChat";
import {
  handleVideoRecordClientDisconnect,
  handleVideoRecordDone,
  handleVideoRecordUpload,
} from "../media/videoRecord";
import {
  handleVideoPlaybackClientDisconnect,
  handleVideoPlaybackEnd,
  requestResumeVideoPlaybackIfPending,
} from "../media/videoPlayback";
import { getVideoBuffer } from "../media/videoBufferStore";
import { receiveWholeReq } from "../stream/receiveWholeReq";
import { gainFromClient, gainReqFromClient } from "../cmd/gainFromClient";
import { m5Switch } from "../rotate/m5Access";
import {
  registerRelay,
  relayOffer,
  relayAnswer,
  relayIce,
  handleRelayDisconnect,
} from "../relay";
import { IoFacade } from "./IoFacade";
import {
  stringEmit,
  videoBufferEmit,
  muteReqEmit,
  noiseCancelEmit,
  erasePrintEmit,
  voiceGenderEmit,
  voskModelEmit,
  voskTimbreEmit,
} from "./ioEmit";
import { handleProjectClientDisconnect } from "../project/projectCommand";
import { broadcastChatRoles } from "../stream/chatRole";
import { handleChatInputRequest } from "../stream/chatInputRequest";
import {
  handleSttAudio,
  handleSttClientConnect,
  handleSttDisconnect,
  handleSttResult,
  handleSttToggle,
  isSttBridgeConnect,
  registerSttBridge,
} from "../stt/handlers";
import { subscribeStatus, unsubscribeStatus } from "./statusStream";

let strings = "";

export const deserialize = (raw: string): { type: string; data: unknown } => {
  return JSON.parse(raw, (_key, value) => {
    if (value && typeof value === "object" && value.__type === "ArrayBuffer") {
      const buf = Buffer.from(value.data, "base64");
      // Buffer.from(string, "base64") は短いデータで Node の内部プール
      // (Buffer.poolSize=8192) からスライスを返すことがある。.buffer をそのまま
      // 返すとプール全体 (8192 バイト) が露出し、先頭に他バッファの残骸が
      // 混入する。実データの範囲だけ切り出して新しい ArrayBuffer を返す。
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    }
    return value;
  });
};

export const wsServer = (
  httpserver: Https.Server | Http.Server
): IoFacade => {
  const facade = new IoFacade();
  ioState.io = facade;

  const wss = new WebSocketServer({
    server: httpserver,
    path: "/ws",
    // VIDEOBUFFER の 32MB blob を base64 化しても収まる上限。
    maxPayload: 48 * 1024 * 1024,
  });

  wss.on("connection", (ws: WebSocket, req) => {
    const id = facade.generateId();
    const rawAddress = req.socket.remoteAddress ?? "";
    const ipAddress = rawAddress.includes("::ffff:")
      ? rawAddress.split("::ffff:")[1]
      : rawAddress;

    facade.addClient(id, ws);
    ws.send(JSON.stringify({ type: "connected", data: { id } }));
    // 接続直後（クライアントの初期化前を含む）に現在のミュート状態を送る。
    // フロント側は初期化前でも flagState.mute に保持し、initAudio 時に反映する。
    muteReqEmit(flagState.mute, id);
    // /vosk ページも含め、接続時に現在の VOICE 男声/女声設定を同期する。
    voiceGenderEmit(cmdState.voiceGender, id);
    voskModelEmit(flagState.voskModel, id);
    voskTimbreEmit(flagState.voskTimbre, id);

    const onMessage = async (rawData: Buffer) => {
      let msg: unknown;
      try {
        msg = deserialize(rawData.toString());
      } catch {
        console.error("invalid JSON from client", id);
        return;
      }
      if (!isRecord(msg) || typeof msg.type !== "string") {
        console.error("invalid message envelope from client", id);
        return;
      }
      const { type, data } = msg;

      switch (type) {
        case "connectFromClient": {
          if (!isConnectData(data)) {
            console.warn("invalid connectFromClient data:", id);
            break;
          }
          // whisper-bridge は通常クライアントではなく疑似 STT クライアントとして扱う。
          if (isSttBridgeConnect(data)) {
            if (!registerSttBridge(data, id)) {
              console.warn("stt bridge auth failed:", id);
              ws.close(1008, "unauthorized");
            }
            break;
          }
          const result = connectFromClient(data, id, ipAddress);
          if (result) {
            ws.send(JSON.stringify({ type: "debugFromServer" }));
            emitClientSettings(id);
            // 接続直後の同期を取りこぼしても、初期化完了後の登録時に再送する。
            muteReqEmit(flagState.mute, id);
            handleSttClientConnect(id);
            // クライアント個別の NOISECANCEL 状態を接続時に同期する。
            noiseCancelEmit(clientState.client[id]?.noiseCancel ?? false, id);
            // CHAT IN/OUT の役割を接続時に同期する。
            broadcastChatRoles();
            // 再生対象の端末が復帰したため、待機中の再生があれば再開する。
            requestResumeVideoPlaybackIfPending();
          } else {
            console.log("connectFromClient failed");
          }
          break;
        }

        case "sttToggleFromClient": {
          if (!isSttToggleData(data)) {
            console.warn("invalid sttToggleFromClient data:", id);
            break;
          }
          if (!handleSttToggle(id, data)) {
            console.warn("sttToggleFromClient from unregistered client:", id);
          }
          break;
        }

        case "sttAudioFromClient": {
          if (!isSttAudioData(data)) {
            console.warn("invalid sttAudioFromClient data:", id);
            break;
          }
          handleSttAudio(id, data);
          break;
        }

        case "sttResultFromClient": {
          if (!isSttResultData(data)) {
            console.warn("invalid sttResultFromClient data:", id);
            break;
          }
          if (!handleSttResult(id, data)) {
            console.warn("rejected sttResultFromClient:", id, data.clientId);
          }
          break;
        }

        // ステータス監視用の observer 接続。通常クライアントとして登録しない。
        // 購読中は音声・映像などの broadcast から除外し、statusFromServer のみ送る。
        case "statusSubscribeFromClient": {
          facade.markObserver(id);
          subscribeStatus(id);
          break;
        }

        case "statusUnsubscribeFromClient": {
          unsubscribeStatus(id);
          facade.unmarkObserver(id);
          break;
        }

        case "charFromClient": {
          if (typeof data !== "string") {
            console.warn("invalid charFromClient data:", id);
            break;
          }
          console.log("id: " + id);
          strings = charProcess(data, strings, id);
          break;
        }

        // GAIN UI を開いたときなど、入力途中の文字列だけを破棄する。
        case "clearStringFromClient": {
          strings = "";
          erasePrintEmit();
          break;
        }

        case "chatFromClient": {
          if (!isChatData(data)) {
            console.warn("invalid chatFromClient data:", id);
            break;
          }
          console.log("debug chatFromClient", currentState.stream);
          // PLAYBACK は録音した端末の index を保存する。クライアントから
          // 送られた値は信用せず、接続中の clientState から補完する。
          const recorderIndex = clientState.client[id]?.index;
          const buffer = {
            ...data,
            from: data.from ?? id,
            ...(data.source === "PLAYBACK" && recorderIndex !== undefined
              ? { recorderIndex }
              : {}),
          } as buffStateType;
          await chatReceive(buffer);
          break;
        }

        case "streamReqFromClient": {
          let source: string;
          let index: number | undefined;
          if (typeof data === "string") {
            source = data;
          } else if (isStreamReqData(data)) {
            source = data.source;
            index = data.index;
          } else {
            console.warn("invalid streamReqFromClient data:", id);
            break;
          }
          console.log(source, "index:", index);
          if (currentState.stream[source]) {
            if (source === "PLAYBACK") {
              // フロントエンドは絞り込み条件を送らないため、開始時に
              // サーバ側で決めた条件を継続要求へ引き継ぐ。
              const request = resolvePlaybackRequest(id, index);
              if (request === null) {
                // 古い再生端末からの遅延要求。QUANTIZE 中は毎小節
                // 要求が来るため、ここではログを出さずに捨てる。
                break;
              }
              await execStream(
                source,
                id,
                undefined,
                request.recordIndex,
                undefined,
                request.recorderIndex,
                { continuation: true },
              );
            } else {
              await execStream(source, id, undefined, index, undefined, undefined, {
                continuation: true,
              });
            }
          }
          break;
        }

        case "chatInputRequestFromClient": {
          // OUT 端末が再生後に次の入力を要求する。IN 指定端末から選んで
          // chatReqFromServer を送る。
          handleChatInputRequest();
          break;
        }

        case "workletBufferFromClient": {
          if (!isWorkletData(data)) {
            console.warn("invalid workletBufferFromClient data:", id);
            break;
          }
          await workletBufferFromClient(data, id);
          break;
        }

        case "mediaUploadFromClient":
          if (!isMediaUploadData(data)) {
            console.warn("invalid mediaUploadFromClient data:", id);
            break;
          }
          // Redis 障害等で reject してもハンドラの未処理 rejection にしない。
          try {
            await mediaUploadFromClient(
              data as {
                container: string;
                mimeType: string;
                blob: ArrayBuffer;
              },
              id
            );
          } catch (err) {
            console.error("mediaUploadFromClient failed:", err);
          }
          break;

        case "videoChatFromClient": {
          if (!isVideoChatUploadData(data)) {
            console.warn("invalid videoChatFromClient data:", id);
            break;
          }
          try {
            await handleVideoChatUpload(data, id);
          } catch (err) {
            console.error("videoChatFromClient failed:", err);
          }
          break;
        }

        case "videoRecordFromClient": {
          if (!isVideoRecordUploadData(data)) {
            console.warn("invalid videoRecordFromClient data:", id);
            break;
          }
          try {
            await handleVideoRecordUpload(data, id);
          } catch (err) {
            console.error("videoRecordFromClient failed:", err);
          }
          break;
        }

        case "videoRecordDoneFromClient": {
          if (!isVideoRecordDoneData(data)) {
            console.warn("invalid videoRecordDoneFromClient data:", id);
            break;
          }
          try {
            await handleVideoRecordDone(data, id);
          } catch (err) {
            console.error("videoRecordDoneFromClient failed:", err);
          }
          break;
        }

        case "videoPlaybackEndFromClient": {
          if (!isVideoPlaybackEndData(data)) {
            console.warn("invalid videoPlaybackEndFromClient data:", id);
            break;
          }
          try {
            await handleVideoPlaybackEnd(data, id);
          } catch (err) {
            console.error("videoPlaybackEndFromClient failed:", err);
          }
          break;
        }

        // Tab5 向け VIDEOCHAT (MJPEG + PCM)。WebM へ変換して既存キューへ載せる。
        case "videoChatTab5FromClient": {
          if (!isVideoChatTab5UploadData(data)) {
            console.warn("invalid videoChatTab5FromClient data:", id);
            break;
          }
          try {
            await handleVideoChatTab5Upload(data, id);
          } catch (err) {
            console.error("videoChatTab5FromClient failed:", err);
          }
          break;
        }

        // PLAYVIDEOBUFFER: 保持している直近の録画を要求元クライアントへ返す。
        case "videoBufferReqFromClient": {
          // Redis 障害や保持データの破損 (JSON.parse) で reject しても
          // ハンドラの未処理 rejection にしない。
          try {
            const videoBuffer = await getVideoBuffer();
            if (videoBuffer === null) {
              console.log("videoBufferReqFromClient: no recording stored");
              // 要求端末に「保持が無い」ことを表示する。
              stringEmit("NO VIDEOBUFFER", true, id);
              break;
            }
            videoBufferEmit(videoBuffer, id);
          } catch (err) {
            console.error("videoBufferReqFromClient failed:", err);
          }
          break;
        }

        case "gainFromClient":
          if (!isGainData(data)) {
            console.warn("invalid gainFromClient data:", id);
            break;
          }
          console.log("gainFromClient", data);
          gainFromClient(data as gainStateType, facade);
          break;

        case "gainReqFromClient":
          console.log("gainReqFromClient", id);
          gainReqFromClient(facade);
          break;

        case "wholeReqFromClient":
          if (data !== undefined && !isWholeData(data)) {
            console.warn("invalid wholeReqFromClient data:", id);
            break;
          }
          await receiveWholeReq(
            data as
              | {
                  audio: ArrayBuffer;
                  video: string;
                  source: string;
                  bufferSize: number;
                }
              | undefined
          );
          break;

        case "rotateReqFromClient": {
          if (typeof data !== "boolean") {
            console.warn("invalid rotateReqFromClient data:", id);
            break;
          }
          console.log("rotateReqFromClient", id, data);
          await m5Switch("rotation", data);
          break;
        }

        case "faceDetectFromClient": {
          if (!isFaceDetectData(data)) {
            console.warn("invalid faceDetectFromClient data:", id);
            break;
          }
          const faceCount = data.faces?.length ?? 1;
          console.log("faceDetectFromClient", id, "faces:", faceCount, data);
          resetFaceDetectFailures(id);
          countersRedis.increment("faceDetect").then((count) => {
            console.log("faceDetect count:", count);
          });
          // 顔認識ON時に全端末へ各ストリームの1バッファを送って保存させる。
          // 表情検知時の再生指示より先に届くよう、分岐の前に送信する。
          try {
            await broadcastFaceDetectStreams();
          } catch (err) {
            console.error("faceDetectStreamBuffer broadcast failed:", err);
          }
          // faces がある場合は代表顔（面積最大 = 先頭）の表情を使う。
          // 旧形式（faces なし）はトップレベルの expression を使う。
          const expression = data.faces?.[0]?.expression ?? data.expression;
          void branchFaceExpression(expression, id).catch((err) => {
            console.error("branchFaceExpression failed:", err);
          });
          break;
        }

        case "faceDetectStatusFromClient": {
          if (!isFaceDetectStatusData(data)) {
            console.warn("invalid faceDetectStatusFromClient data:", id);
            break;
          }
          receiveFaceDetectStatus(id, data.detected);
          break;
        }

        // ---- /webrtc 受信映像のリレー (中継) シグナリング ----
        // 既存ロジックとは分離した relay* 系。chat_sync とは無関係で、
        // chat_itsuki 内ブラウザ間 (/webrtc sender ←→ /relay receiver) の中継。
        case "relayRegisterFromClient":
          if (!isRelayRegisterData(data)) {
            console.warn("invalid relayRegisterFromClient data:", id);
            break;
          }
          registerRelay(data.role, id);
          break;

        case "relayOfferFromClient": {
          if (
            !isRecord(data) ||
            typeof data.to !== "string" ||
            !isSdpDescription(data.offer)
          ) {
            console.warn("invalid relayOfferFromClient data:", id);
            break;
          }
          relayOffer(data.to, data.offer, id);
          break;
        }

        case "relayAnswerFromClient": {
          if (
            !isRecord(data) ||
            typeof data.to !== "string" ||
            !isSdpDescription(data.answer)
          ) {
            console.warn("invalid relayAnswerFromClient data:", id);
            break;
          }
          relayAnswer(data.to, data.answer, id);
          break;
        }

        case "relayIceFromClient": {
          if (
            !isRecord(data) ||
            typeof data.to !== "string" ||
            !isIceCandidate(data.candidate)
          ) {
            console.warn("invalid relayIceFromClient data:", id);
            break;
          }
          relayIce(data.to, data.candidate, id);
          break;
        }

        case "resizeFromClient": {
          if (!isResizeData(data)) {
            console.warn("invalid resizeFromClient data:", id);
            break;
          }
          updateClientSize(id, data);
          break;
        }

        default:
          console.log("unknown message type:", type);
      }
    };

    ws.on("message", (rawData: Buffer) => {
      void onMessage(rawData).catch((error) => {
        console.error(`[ws] message handling failed (${id}):`, error);
      });
    });

    ws.on("close", () => {
      console.log("disconnect:", id);
      unsubscribeStatus(id);
      facade.removeClient(id);
      handleRelayDisconnect(id);
      handleSttDisconnect(id);
      removeClientState(id);
      handleVideoRecordClientDisconnect(id);
      void handleVideoPlaybackClientDisconnect(id).catch((err) => {
        console.error("videoPlayback disconnect handling failed:", err);
      });
      handleProjectClientDisconnect();
    });
  });

  return facade;
};
