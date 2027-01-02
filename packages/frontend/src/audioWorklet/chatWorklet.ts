import {
  contextState,
  audioWorkletState,
  faceDetectChatBuffer,
  noiseCancelState,
  sttState,
} from "../state";
import { SocketFacade } from "../socket/SocketFacade";
import { toBase64 } from "../canvasEvent/toBase64";
import { bufferSizeState, wholeState } from "../state";
import { hasLoop, loopPlay } from "../stream/loop/loopPlay";
import { isFaceDetectionActive } from "../faceApi";

let messageCount = 0; // CHAT/TIMELAPSE 以外の送信を間引くためのカウンタ
// 8192 frames × 2 ≒ 371ms。旧 2048 frames × 8 と同じ間隔を維持する。
const SEND_INTERVAL_BUFFERS = 2;
// 映像の JPEG エンコード間隔の下限。音声は毎バッファ送信しつつ、
// CHAT 時に 186ms ごと走る toBase64() の頻度を抑える。
const VIDEO_ENCODE_INTERVAL_MS = 300;
let lastVideoData = "";
let lastVideoEncodedAt = 0;

export async function chatWorklet(stream: MediaStream, socket: SocketFacade) {
  await contextState.audioContext.audioWorklet.addModule("chat-processor.js");
  const rawInput =
    audioWorkletState.chat.rawInput ??
    contextState.audioContext.createMediaStreamSource(stream);
  const cleanInput = audioWorkletState.chat.cleanInput ?? rawInput;
  audioWorkletState.chat.audioWorklet = new AudioWorkletNode(
    contextState.audioContext,
    "chat-processor",
    {
      numberOfInputs: 2,
      numberOfOutputs: 0,
      channelCount: 1,
      channelCountMode: "explicit",
      processorOptions: {
        initialBufferLength: audioWorkletState.chat.length,
      },
    },
  );

  // メッセージ受信（ワークレット → メイン）
  audioWorkletState.chat.audioWorklet.port.onmessage = async (event) => {
    const { type, payload } = event.data ?? {};
    if (type === "log") {
      console.log("[worklet]", payload);
      return;
    }
    if (type !== "buffer") {
      return;
    }

    messageCount++;
    // AudioWorklet のバッファ周期で定期的に LOOP 再生する（録音フラグには依存しない）
    if (messageCount % SEND_INTERVAL_BUFFERS === 0 && hasLoop()) {
      loopPlay();
    }

    // console.log("audioWorkletState.chat.flag:", audioWorkletState.chat.flag);
    const activeStreams = Object.keys(audioWorkletState.chat.flag).filter(
      (streamSource) => audioWorkletState.chat.flag[streamSource],
    );
    // 顔認識中はストリームの送信フラグがONでなくても、audioWorklet から
    // メッセージを受信するたびに最新の音声・映像を1バッファだけ更新する。
    const shouldCaptureFaceDetect = isFaceDetectionActive();
    // CHAT/TIMELAPSE が有効なら毎バッファ、それ以外だけなら
    // SEND_INTERVAL_BUFFERS に 1 回送信する。
    // 送信しないバッファでは video の base64 化も行わない。
    const shouldSend =
      activeStreams.length > 0 &&
      (activeStreams.includes("CHAT") ||
        activeStreams.includes("TIMELAPSE") ||
        messageCount % SEND_INTERVAL_BUFFERS === 0);
    const shouldSendStt = sttState.enabled;
    if (!shouldCaptureFaceDetect && !shouldSend && !shouldSendStt) {
      return;
    }
    // payload は { raw, clean } の2バッファ。旧キャッシュの
    // 単一 ArrayBuffer も受けられるようにしておく。
    const bufferPayload = payload as
      | ArrayBuffer
      | { raw: ArrayBuffer; clean?: ArrayBuffer };
    const rawAudio =
      bufferPayload instanceof ArrayBuffer
        ? bufferPayload
        : bufferPayload?.raw;
    const cleanAudio =
      bufferPayload instanceof ArrayBuffer
        ? bufferPayload
        : bufferPayload?.clean ?? bufferPayload?.raw;
    if (!rawAudio) {
      return;
    }

    try {
      let video: string | null = null;
      const getVideo = (): string => {
        if (video !== null) {
          return video;
        }
        const now = Date.now();
        if (
          lastVideoData === "" ||
          now - lastVideoEncodedAt >= VIDEO_ENCODE_INTERVAL_MS
        ) {
          const encoded = toBase64();
          if (encoded !== "") {
            lastVideoData = encoded;
            lastVideoEncodedAt = now;
          }
        }
        video = lastVideoData;
        return video;
      };

      if (shouldSendStt) {
        // backend は生のサンプルレートのまま bridge へ中継し、bridge 側で
        // 16kHz mono s16le へリサンプリングする。
        socket.emit("sttAudioFromClient", {
          audio: rawAudio,
          sampleRate: contextState.audioContext.sampleRate,
        });
      }

      if (shouldCaptureFaceDetect) {
        // 顔認識中は送信フラグに関係なく最新1バッファだけ保持する。
        faceDetectChatBuffer.audio = rawAudio;
        faceDetectChatBuffer.video = getVideo();
      }

      if (shouldSend) {
        const videoData = getVideo();
        Object.keys(audioWorkletState.chat.flag).forEach((streamSource) => {
          const isChatOrTimelapse =
            streamSource === "CHAT" || streamSource === "TIMELAPSE";
          // CHAT/TIMELAPSE は毎バッファ送信する。それ以外は負荷軽減のため
          // SEND_INTERVAL_BUFFERS に1回だけ送信する。
          if (
            !isChatOrTimelapse &&
            messageCount % SEND_INTERVAL_BUFFERS !== 0
          ) {
            return;
          }
          if (audioWorkletState.chat.flag[streamSource]) {
            // CHAT 送信だけ NLMS 後のマイクを使う。PLAYBACK/TIMELAPSE は
            // 生マイクのままにする。
            const useClean =
              streamSource === "CHAT" &&
              noiseCancelState.modeEnabled &&
              noiseCancelState.chatActive;
            const audio = useClean ? cleanAudio : rawAudio;
            // socket.emit("audiobufferFromClient", {
            //   buffer: ab,
            //   type: streamSource,
            // });
            socket.emit("workletBufferFromClient", {
              video: videoData,
              audio: audio,
              source: streamSource,
              bufferSize: bufferSizeState.bufferSize,
              ...(["PLAYBACK"].includes(streamSource)
                ? { index: audioWorkletState.chat.recordIndex.PLAYBACK }
                : {}),
            });

            if (streamSource === "CHAT" || streamSource === "TIMELAPSE") {
              // CHAT と TIMELAPSE は送信後にフラグを下ろす
              audioWorkletState.chat.flag[streamSource] = false;
            }
          }
        });
        if (wholeState.flag) {
          wholeState.audio = rawAudio;
          wholeState.video = videoData;
        }
      }
    } catch (err) {
      console.error("POST failed:", err);
    }
  };

  // input 0: 生マイク、input 1: NLMS 後マイク
  rawInput.connect(audioWorkletState.chat.audioWorklet, 0, 0);
  cleanInput.connect(audioWorkletState.chat.audioWorklet, 0, 1);
}

// 動的に bufferLengthState を変更したい場合
export function setBufferLengthState(next: number) {
  audioWorkletState.chat.length = Math.max(1, next | 0); // 1以上の整数に
  const node = audioWorkletState.chat.audioWorklet;
  if (node && "port" in node) {
    node.port.postMessage({
      type: "updateBufferLengthState",
      payload: audioWorkletState.chat.length,
    });
  }
}
