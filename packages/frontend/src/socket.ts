import {
  canvasState,
  chatRoleState,
  flagState,
  metronomeState,
  quantizeState,
  socketState,
  sttState,
  streamChunk,
  loopChunk,
  streamFlagState,
  streamState,
  timelapseState,
  webRtcState,
  audioWorkletState,
  faceDetectStreamBuffers,
  noiseCancelState,
  voiceState,
} from "./state";

import {
  bpmStreamStateType,
  FaceDetectStreamBufferType,
  filterStateType,
  VideoChatClipType,
  wholeCmdOption,
  voiceGenderType,
} from "../../../types";
import { emojiState, erasePrint, textPrint, showImage, flickering, drawTile, clearTiles } from "./canvasEvent";
import { stopCmd, cmdFromServer } from "./cmd";
import { quantizeFromServer, playPendingQuantizeChunk } from "./quantize/quantizeFromServer";
import { quantizeParamFromServer } from "./quantize/quantizeParamFromServer";
import { chatReq, requestChatInput, recordReqFromServer, streamPlay, playAudioStream, playFaceDetectBuffer, playFaceDetectStreamBuffer } from "./stream";
import { setGainUI } from "./ui/gainUI";
import { applyGlobalGain } from "./webaudio/params/applyGlobalGain";
import { wholeCmd } from "./cmd/wholeCmd";
import { initFaceDetection, stopFaceDetection } from "./faceApi";
import {
  recordAll,
  uploadRecording,
  playRecording,
  handleVideoChatRequest,
  handleVideoChatMirror,
  stopVideoChat,
  handleVideoRecordRequest,
  stopVideoRecord,
  handleVideoPlayback,
  handleVideoPlaybackMirror,
  stopVideoPlayback,
} from "./mediaRecorder";
import { bpmFromServer } from "./quantize/bpmFromServer";
import {
  loopClear,
  loopToggle,
} from "./stream/loop/loopToggle";
import { streamReq } from "./stream/streamReq";
import { isVoiceGender, voice } from "./voice";
import { mute } from "./webaudio";
import { noiseCancelSwitch } from "./audioWorklet/noiseCancelWorklet";
import {
  cleanupTorch,
  handleTorchCommand,
  updateTorchBpm,
} from "./stream/torch";

export const socket = (): void => {
  // 再接続時も最新のグローバルゲインを取得する。
  socketState.socket.on("connected", () => {
    socketState.socket.emit("gainReqFromClient");
  });

  socketState.socket.on("accelarateFlagFromServer", () => {
    if (flagState.isMobile) {
      if (!flagState.accelarateFlag) {
        flagState.accelarateFlag = true;
      } else {
        flagState.accelarateFlag = false;
      }
    } else {
      textPrint("This device is not mobile");
    }
  });

  socketState.socket.on(
    "bpmFromServer",
    (data: { bpm: number; source: string[] }) => {
      bpmFromServer(data);
      updateTorchBpm(data?.bpm);
    },
  );

  // WebRTC 通話は /webrtc 端末のブラウザ (SyncClient) が chat_sync と直接やり取りする。
  // 旧構成の MediaRecorder 中継 (bufferRecReqFromServer 等) / MSE 受信
  // (mediaChunkFromServer 等) はバックエンド werift の撤去に伴い廃止した。

  socketState.socket.on("bufferFromServer", (data) => {
    const uint8Array = new Uint8Array(data);
    const blob = new Blob([uint8Array]);
    const url = URL.createObjectURL(blob);
    // videoElement.src = url;
    webRtcState.videoPlayer.src = webRtcState.videoPlayer !== null ? url : null;
    textPrint("buffer");
  });


  socketState.socket.on("chatReqFromServer", () => {
    chatReq(String(socketState.socket.id));
    setTimeout(() => {
      erasePrint();
    }, 1000);
  });

  socketState.socket.on(
    "chatRoleFromServer",
    (data: { in?: boolean; out?: boolean }) => {
      chatRoleState.in = data?.in !== false;
      chatRoleState.out = data?.out !== false;
    },
  );

  // happy 表情の検出端末へ送られる。保持している最新の chat 用1チャンクを再生する。
  socketState.socket.on("playFaceDetectChatFromServer", () => {
    playFaceDetectBuffer();
  });

  // fearful / surprised 表情の検出端末へ送られる。
  // サーバーでランダム選択された source の保存バッファを再生する。
  socketState.socket.on(
    "playFaceDetectStreamFromServer",
    (data?: { source?: string }) => {
      playFaceDetectStreamBuffer(data?.source);
    },
  );

  // 顔認識ON時に全端末へ届く各ストリームの1バッファ。
  // この時点では再生せず、ストリーム種別ごとに1バッファだけ保存する。
  socketState.socket.on(
    "faceDetectStreamBufferFromServer",
    (data: FaceDetectStreamBufferType) => {
      if (!data?.source) return;
      faceDetectStreamBuffers[data.source] = {
        source: data.source,
        audio: new Float32Array(data.audio),
        video: data.video,
        sampleRate: data.sampleRate,
        glitch: data.glitch,
        bufferSize: data.bufferSize,
        duration: data.duration,
        filter: data.filter,
      };
    },
  );


  // CHATのみ向けにする
  socketState.socket.on(
    "chatFromServer",
    (data: { video: string; audio?: ArrayBuffer; source: string, bufferSize: number, sampleRate: number, glitch: boolean,duration?: number, tile?: boolean, key?: string, request?: boolean, mirror?: boolean, position?: { top: number; left: number; width: number; height: number } }) => {
      // TILEモード: 投影先。音声は再生し、映像はタイルとして描画する。
      // 通常の最大化描画 (showImage) や再要求 (streamReq) は行わない。
      if (data.tile) {
        // ミラー（画像のみ）は音声データを含まないため変換・再生しない。
        if (!data.mirror) {
          const float32Array = new Float32Array(data.audio);
          const streamData = {
            audio: float32Array,
            sampleRate: data.sampleRate,
            glitch: data.glitch,
            bufferSize: data.bufferSize,
            video: data.video,
            source: data.source,
          };
          playAudioStream(
            float32Array,
            data.sampleRate,
            data.glitch,
            data.bufferSize,
          );
          // 投影先自身が音声の送出先の場合は次フレームを要求して継続する。
          if (data.request) {
            streamReq(socketState.socket, "CHAT", streamData, data.source);
          }
        }
        if (data.video && data.position && data.key) {
          drawTile(data.video, data.position, data.key);
        }
        return;
      }
      // 音声なしの全画面ミラー: 映像のみ表示し、音声再生・次フレーム要求は行わない。
      if (data.mirror) {
        if (data.video) {
          showImage(data.video);
        }
        return;
      }
      const float32Array = new Float32Array(data.audio);
      const streamData = {
        audio: float32Array,
        sampleRate: data.sampleRate,
        glitch: data.glitch,
        bufferSize: data.bufferSize,
        video: data.video,
        source: data.source,
      };
      const streamType = data.source === "CHAT" ? "CHAT" : "STREAM";
      loopChunk[data.source] = streamData;
      if(!quantizeState.stream.CHAT.flag || !Object.keys(quantizeState.stream).includes(data.source)) {
        streamPlay(streamType, streamData);
        streamReq(socketState.socket, streamType, streamData, data.source);
      } else {
        streamChunk[data.source] = streamData;
        playPendingQuantizeChunk(data.source);
        if (streamType === "CHAT") {
          requestChatInput();
        }
      }
    },
  );

  socketState.socket.on(
    "cmdFromServer",
    (cmd: {
      cmd: string;
      property: string;
      value: number;
      flag: boolean;
      target?: string;
      overlay?: boolean;
      fade?: number;
      portament?: number;
      gain?: number;
      solo?: boolean;
    }) => {
      cmdFromServer(cmd);
      canvasState.stringsClient = "";
    },
  );


  socketState.socket.on(
    "emojiFromServer",
    (data: { state: boolean; text: string }) => {
      textPrint(data.text, { timeout: true });
      // setTimeout(() => {
      //   erasePrint();
      // }, 500);
      emojiState(data.state);
    },
  );

  socketState.socket.on("erasePrintFromServer", () => {
    // erasePrint(stx, strCnvs)
    erasePrint();
  });

  // TILEモード: 投影先の全タイルを消去する。
  socketState.socket.on("tileClearFromServer", () => {
    clearTiles();
  });

  // gainFromClient(スライダー操作)/ gainReqFromClient(UI を開く)への応答。
  // 表示を更新し、グローバル音量を発音中の音声へ即時適用する。
  socketState.socket.on("gainFromServer", (data) => {
    const normalized = setGainUI(data);
    applyGlobalGain(normalized);
  });

  socketState.socket.on("gpsFlagFromServer", () => {
    if (flagState.isMobile) {
      if (!flagState.gpsFlag) {
        flagState.gpsFlag = true;
      } else {
        flagState.gpsFlag = false;
      }
    } else {
      textPrint("This device is not mobile", { timeout: false });
    }
  });

  socketState.socket.on(
    "loopToggleFromServer",
    (data: { stream: string; target: string }) => {
      console.log("loopToggleFromServer debug", data);
      loopToggle(data.stream, data.target);
    },
  );

  socketState.socket.on(
    "loopClearFromServer",
    (data: { stream: string; target: string }) => {
      loopClear(data.stream, data.target);
    },
  );


  socketState.socket.on("mediaRecReqFromServer", async () => {
    await recordAll(streamState.stream as MediaStream, 5000).then((recordings) => {
      console.log(recordings);
      recordings.forEach(async (recording) => {
        await uploadRecording(recording, socketState.socket).then((result) => {
          console.log(result);
        });
      });
    });
  });

  socketState.socket.on(
    "mediaRecFromServer",
    (data: { container: string; mimeType: string; blob: ArrayBuffer }) => {
      console.log(`mediaRecFromServer: container=${data.container} mimeType=${data.mimeType} size=${data.blob?.byteLength ?? 0}`);
      playRecording(data);
    },
  );

  socketState.socket.on("muteReqFromServer", (data: { flag: boolean }) => {
    if (data.flag !== undefined) {
      mute(data.flag);
    }
  });

  socketState.socket.on("noiseCancelFromServer", (data: { bool: boolean }) => {
    const next = Boolean(data.bool);
    const changed = noiseCancelState.modeEnabled !== next;
    noiseCancelSwitch(next);
    if (changed) {
      textPrint(next ? "NOISECANCEL ON" : "NOISECANCEL OFF", {
        timeout: true,
        timeoutDuration: 2000,
      });
    }
  });

  socketState.socket.on("quantizeFromServer", (data: bpmStreamStateType) => {
    quantizeFromServer(data);
  });


  socketState.socket.on("quantizeParamFromServer", (data: {data: bpmStreamStateType; stream: string[]}) => {
    quantizeParamFromServer(data.data, data.stream);
  });

  socketState.socket.on(
    "recordReqFromServer",
    (data: { source: string; timeout: number, index?: number, textPrint?: boolean }) => {
      console.log("recordReqFromServer debug", data);
      recordReqFromServer(data);
      if(data.textPrint === undefined || data.textPrint) {
        textPrint("RECORD", { timeout: true, timeoutDuration: data.timeout });
      }
      // setTimeout(() => {
      //   erasePrint();
      // }, data.timeout);
    },
  );

  socketState.socket.on(
    "stopFromServer",
    (data: { fadeOutVal: number; target?: string }) => {
      stopVideoChat();
      stopVideoRecord();
      stopVideoPlayback();
      erasePrint();
      if (data.target === undefined || data.target === "ALL") {
        stopCmd(data.fadeOutVal);
      }
      textPrint("STOP", { timeout: true, timeoutDuration: 800 });
    },
  );

  // CHAT以外のSTREAM向け
  socketState.socket.on(
    "streamFromServer",
    (data: {
      source: string;
      audio: Float32Array;
      video?: string;
      sampleRate: number;
      glitch: boolean;
      bufferSize: number;
      duration?: number;
      floating?: boolean;
      position?: { top: number; left: number; width: number; height: number };
      target?: string;
      filter?: filterStateType;
      index?: number;
      tile?: boolean;
      key?: string;
      request?: boolean;
      mirror?: boolean;
    }) => {
      // 音声なしの全画面ミラー: 映像のみ表示し、音声再生・次フレーム要求は行わない。
      if (data.mirror && !data.tile) {
        if (data.video) {
          showImage(data.video);
        }
        return;
      }
      streamFlagState[data.source] = true;
      // TILEモード: 投影先。映像はタイルとして描画する。
      // 通常の最大化描画 (showImage) は行わない。
      if (data.tile) {
        // ミラー（画像のみ）は音声データを含まない。音声は通常端末側で再生する。
        if (!data.mirror) {
          playAudioStream(
            data.audio,
            data.sampleRate,
            data.glitch,
            data.bufferSize,
            data.filter,
          );
        }
        if (data.video && data.position && data.key) {
          drawTile(data.video, data.position, data.key);
        }
        // 投影先自身が送出先の場合は次フレームを要求してストリームを継続する。
        if (data.request) {
          streamReq(socketState.socket, "STREAM", data, data.source);
        }
        return;
      }
      if (quantizeState.stream[data.source]?.flag) {
        streamChunk[data.source] = data;
        loopChunk[data.source] = data;
        playPendingQuantizeChunk(data.source);
      } else {
        if (data.floating === undefined || !data.floating) {
          loopChunk[data.source] = data;
          streamPlay("STREAM", data);
          streamReq(socketState.socket, "STREAM", data, data.source);
        } else {
          showImage(data.video, data.position);
        }
      }
    },
  );

  socketState.socket.on(
    "stringsFromServer",
    (data: { strings: string; timeout: boolean; align?: "left" }) => {
      // console.log("stringsFromServer", data.strings);
      textPrint(data.strings + "debug", { timeout: data.timeout });
      erasePrint();
      canvasState.stringsClient = data.strings;
      textPrint(canvasState.stringsClient, {
        timeout: data.timeout,
        align: data.align,
      });
    },
  );

  socketState.socket.on(
    "sttFromServer",
    (data: { text: string; from?: string; t?: number }) => {
      if (!data || typeof data.text !== "string" || data.text.length === 0) {
        return;
      }
      // canvas の fillText で描画するため HTML として解釈されない。
      textPrint(data.text, { timeout: true, timeoutDuration: 4000 });
    },
  );

  socketState.socket.on(
    "sttStatusFromServer",
    (data: { enabled: boolean; bridgeConnected: boolean }) => {
      if (!data) return;
      sttState.enabled = Boolean(data.enabled);
      sttState.bridgeConnected = Boolean(data.bridgeConnected);
    },
  );

  socketState.socket.on("torchCmdFromServer", (data) => {
    handleTorchCommand(data);
  });

  socketState.socket.on("timelapseFromServer", (data) => {
    console.log("timelapseFromServer", data);
    if (data.cmd === "FALSE") {
      timelapseState.flag = false;
    } else if (data.cmd === "TRUE") {
      timelapseState.flag = true;
    } else if (data.cmd === "GET") {
      // timelapseState.trriger = true;
      audioWorkletState.chat.flag.TIMELAPSE = true;
      if (!timelapseState.flag) {
        timelapseState.flag = true;
        setTimeout(() => {
          timelapseState.flag = false;
        }, 5000);
      }
    }
    textPrint(`TIMELAPSE ${data.cmd}`, { timeout: true });
  });


  socketState.socket.on(
    "workletBufferFromServer",
    (data: { video: string; audio: ArrayBuffer; source: string }) => {
      console.log("workletBufferFromServer");
      console.log(data);
      // data.bufferをfloat32Arrayに変換
      const float32Array = new Float32Array(data.audio);
      const streamData = {
        audio: float32Array,
        sampleRate: 44100,
        glitch: false,
        bufferSize: 8192,
        video: data.video,
        source: data.source,
      };
      const streamType = data.source === "CHAT" ? "CHAT" : "STREAM";
      loopChunk[data.source] = streamData;
      streamPlay(streamType, streamData);
      streamReq(socketState.socket, streamType, streamData, data.source);
      audioWorkletState.chat.flag[data.source] = true;
    },
  );

  socketState.socket.on(
    "videoChatRequestFromServer",
    (data: {
      sessionId: string;
      length: number;
      clip?: VideoChatClipType;
      sampleRate?: number;
      record?: boolean;
      tile?: boolean;
      key?: string;
      position?: { top: number; left: number; width: number; height: number };
    }) => {
      void handleVideoChatRequest(data).catch((err) => {
        console.error("[videoChat] handler failed:", err);
      });
    },
  );

  socketState.socket.on(
    "videoChatMirrorFromServer",
    (data: {
      sessionId: string;
      clip: VideoChatClipType;
      sampleRate?: number;
      tile?: boolean;
      key?: string;
      position?: { top: number; left: number; width: number; height: number };
    }) => {
      try {
        handleVideoChatMirror(data);
      } catch (err) {
        console.error("[videoChat] mirror handler failed:", err);
      }
    },
  );

  socketState.socket.on("videoChatStopFromServer", () => {
    stopVideoChat();
  });

  socketState.socket.on(
    "videoRecordRequestFromServer",
    (data: {
      sessionId: string;
      totalChunks: number;
      minMs: number;
      maxMs: number;
    }) => {
      void handleVideoRecordRequest(data).catch((err) => {
        console.error("[videoRecord] handler failed:", err);
      });
    },
  );

  socketState.socket.on("videoRecordStopFromServer", () => {
    stopVideoRecord();
  });

  socketState.socket.on("videoPlaybackFromServer", (data) => {
    try {
      handleVideoPlayback(data);
    } catch (err) {
      console.error("[videoPlayback] handler failed:", err);
    }
  });

  socketState.socket.on("videoPlaybackMirrorFromServer", (data) => {
    try {
      handleVideoPlaybackMirror(data);
    } catch (err) {
      console.error("[videoPlayback] mirror handler failed:", err);
    }
  });

  socketState.socket.on(
    "videoPlaybackStopFromServer",
    (data?: { playbackId?: string }) => {
      stopVideoPlayback(data?.playbackId);
    },
  );

  socketState.socket.on("voiceGenderFromServer", (data: { gender?: unknown }) => {
    if (isVoiceGender(data?.gender)) {
      voiceState.gender = data.gender;
    }
  });

  socketState.socket.on(
    "voiceFromServer",
    (data: { text: string; lang: string; gender?: voiceGenderType }) => {
      if (isVoiceGender(data?.gender)) {
        voiceState.gender = data.gender;
      }
      // left/right パスと英語は Web Audio 経由でサーバー音声を再生し、
      // 生成失敗時や日本語の通常パスは speechSynthesis にフォールバックする。
      void voice(data);
    },
  );

  // whole
  socketState.socket.on("wholeCmdFromServer", (option: wholeCmdOption) => {
    wholeCmd(option);
  })

  // webRtc関連
  // socketState.socket.on("candidateReqFromServer", (peers: string[]) => {
  //   textPrint("room " + peers.join(","));
  //   if (streamState.stream !== null) {
  //     initRtpPeerConnection(
  //       socketState.socket,
  //       streamState.stream as MediaStream,
  //       peers,
  //     );
  //   }
  // });

  // socketState.socket.on("iceCandidateFromServer", async (candidate) => {
  //   await receiveIceCandidate(candidate);
  // });

  // socketState.socket.on("offerRequestFromServer", async () => {
  //   await createOffer(socketState.socket);
  // });

  // socketState.socket.on("offerFromServer", async (data) => {
  //   await receiveOffer(socketState.socket, data);
  // });

  // socketState.socket.on("answerReqFromServer", async () => {
  //   await createAnswer(socketState.socket);
  // });

  // socketState.socket.on("answerFromServer", async (answer) => {
  //   await receiveAnswer(answer);
  // });

  socketState.socket.on("personDetectFromServer", () => {
    flickering();
  });

  socketState.socket.on(
    "clientSettingsFromServer",
    (data: { facedetection: boolean; hanged: boolean }) => {
      if (data?.facedetection) {
        initFaceDetection().catch((e) =>
          console.error("faceDetection init error:", e),
        );
      } else {
        stopFaceDetection();
      }
    },
  );

  // 切断のみ通知。再接続は SocketFacade が指数バックオフで自動実施する。
  socketState.socket.on("disconnect", () => {
    console.log("disconnect");
    cleanupTorch();
  });
};
