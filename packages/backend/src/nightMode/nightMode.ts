// ナイトモード: 全端末の顔認識停止 + scenarioItsuki 停止 + timelapse バッファ収集停止
// + 全端末 BLACK モード + 全端末の音声出力ミュート。
// HTTP API (POST /api/nightmode {value:boolean}) または NIGHTMODE / MORNINGMODE
// コマンドから enable/disable する。
import { clientState } from "../state";
import { broadcastClientSettings } from "../clientSetting/clientSettingsEmit";
import { stopScenarioItsuki } from "../scenario/scenarioItsuki";
import { stopAllScenarioTimers } from "../scenario/execScenario";
import {
  blackModeEmit,
  masterMuteEmit,
  timelapseEmit,
} from "../socket/ioEmit";

let nightModeActive = false;
// ナイトモード移行前の各クライアントの facedetection 設定を保持し、解除時に復元する。
// 作動中は facedetection を常に false にし、FACEDETECT コマンドも execEnter 側で拒否する。
const savedFaceDetection: { [id: string]: boolean } = {};

export const isNightModeActive = (): boolean => nightModeActive;

export const enableNightMode = (): void => {
  // 二重有効化で「移行前の設定」を false で上書きしない。
  if (nightModeActive) return;

  // 1. すべての端末で顔認識を停止する。
  //    元の設定を保存してから false にして配信し、フロント側で stopFaceDetection() させる。
  Object.keys(clientState.client).forEach((id) => {
    savedFaceDetection[id] = clientState.client[id].facedetection;
    clientState.client[id].facedetection = false;
  });
  broadcastClientSettings();

  // 2. scenarioItsuki と、すでに予約されているシナリオステップを停止する。
  stopScenarioItsuki();
  stopAllScenarioTimers();

  // 3. timelapse によるバッファ収集を停止する（フロントの timelapseState.flag を false に）。
  timelapseEmit("FALSE");

  // 4. すべての端末を BLACK モードにする。
  blackModeEmit(true);

  // 5. すべての端末の音声出力をミュートする。
  masterMuteEmit(true);

  nightModeActive = true;
  console.log("[nightMode] enabled");
};

// ナイトモード作動中に新しく接続してきた端末を、その端末だけナイトモードに合わせる。
// connectFromClient 直後（emitClientSettings の前）に呼ぶ想定。
// 顔認識を無効化し（解除時に元へ戻せるよう元の値を保存）、その端末を BLACK にする。
// 顔認識停止の通知自体は呼び出し側の emitClientSettings が facedetection:false を
// 送ることで行われる。
export const applyNightModeToClient = (id: string): void => {
  if (!nightModeActive) {
    // 再接続時に、前回のナイトモードで残った暗転・ミュートを解除しておく。
    blackModeEmit(false, id);
    masterMuteEmit(false, id);
    return;
  }
  const c = clientState.client[id];
  if (!c) return;
  // 解除時に復元できるよう、この端末の元の facedetection 設定を保存しておく。
  if (savedFaceDetection[id] === undefined) {
    savedFaceDetection[id] = c.facedetection;
  }
  c.facedetection = false;
  // この端末の timelapse バッファ収集も止める。
  timelapseEmit("FALSE", id);
  blackModeEmit(true, id);
  // この端末もミュートする。
  masterMuteEmit(true, id);
  console.log("[nightMode] applied to late-joining client", id);
};

export const disableNightMode = (): void => {
  if (!nightModeActive) return;

  // 顔認識を移行前の設定に復元する（元々 ON だった端末のみ再開する）。
  Object.keys(clientState.client).forEach((id) => {
    if (savedFaceDetection[id] !== undefined) {
      clientState.client[id].facedetection = savedFaceDetection[id];
    }
  });
  Object.keys(savedFaceDetection).forEach((id) => {
    delete savedFaceDetection[id];
  });
  broadcastClientSettings();

  // timelapse によるバッファ収集を再開する。
  timelapseEmit("TRUE");

  // BLACK モードを解除する。
  blackModeEmit(false);

  // 音声出力のミュートを解除する。
  masterMuteEmit(false);

  nightModeActive = false;
  console.log("[nightMode] disabled");
};
