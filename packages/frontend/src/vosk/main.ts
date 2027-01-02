import * as Vosk from "vosk-browser";

import { SocketFacade } from "../socket/SocketFacade";
import { socketState, voiceState } from "../state";
import { textPrint, canvasSizing, erasePrint } from "../canvasEvent";
import { isVoiceGender, voice } from "../voice";

const DEFAULT_MODEL_URL = "/voskModel/vosk-model-small-en-us-0.15.tar.gz";
const DEFAULT_VOICE_LANG = "en-US";
// 意図的に誤認識させるため、認識音声へ混ぜるホワイトノイズの振幅（0〜1）。
// 0 で無効。大きくするほど誤認識しやすくなる。
const NOISE_AMPLITUDE = 0.02;
// チェロ音を母音寄りに加工するためのフォルマント強調（ピーキングフィルタ）。
// F1/F2/F3 付近を強調し、母音のようなスペクトル包絡を作る。
const FORMANT_FILTERS = [
  { frequency: 600, q: 2.0, gain: 12 },
  { frequency: 1200, q: 2.5, gain: 10 },
  { frequency: 2600, q: 3.0, gain: 8 },
];
// 音符のアタックに短いノイズバーストを足して子音（破裂音・摩擦音）のようにする。
const CONSONANT_BURST_AMPLITUDE = 0.08;
const CONSONANT_BURST_MS = 60;
const CONSONANT_ONSET_THRESHOLD = 0.03;

const wsUrl = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws`;
const socket = new SocketFacade(wsUrl);
socketState.socket = socket;

const voskState = {
  text: "",
  recognitionFlag: true,
  voiceFlag: true,
  clicked: false,
  started: false,
  initializing: false,
  enterSpeaking: false,
  lang: "en-US",
  timbreEnabled: true,
};

let model: Vosk.Model | null = null;
let enterSpeechId = 0;
let formantFilters: BiquadFilterNode[] = [];
let resetConsonantBurst = () => {};

const applyTimbreEnabled = () => {
  formantFilters.forEach((filter, index) => {
    filter.gain.value = voskState.timbreEnabled
      ? FORMANT_FILTERS[index].gain
      : 0;
  });
  if (!voskState.timbreEnabled) {
    resetConsonantBurst();
  }
};

const isRecognitionActive = (): boolean =>
  voskState.recognitionFlag && !voskState.enterSpeaking;

const loadModel = (url: string): Promise<Vosk.Model> =>
  new Promise((resolve, reject) => {
    const candidate = new Vosk.Model(url);
    candidate.on("load", (message) => {
      if (message.event === "load" && message.result) {
        resolve(candidate);
      } else {
        candidate.terminate();
        reject(new Error("Vosk model load failed"));
      }
    });
    candidate.on("error", (message) => {
      candidate.terminate();
      reject(
        new Error(
          message.event === "error" && message.error
            ? message.error
            : "Vosk model load failed",
        ),
      );
    });
  });

const resolveModelSelection = async (): Promise<{
  url: string;
  voiceLang: string;
  timbreEnabled: boolean;
}> => {
  try {
    const response = await fetch("/api/vosk-model", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = (await response.json()) as {
      model?: string;
      url?: string;
      voiceLang?: string;
      timbreEnabled?: boolean;
    };
    if (typeof data.url !== "string" || data.url.length === 0) {
      throw new Error("model url is missing");
    }
    return {
      url: data.url,
      voiceLang:
        typeof data.voiceLang === "string" && data.voiceLang.length > 0
          ? data.voiceLang
          : DEFAULT_VOICE_LANG,
      timbreEnabled: data.timbreEnabled !== false,
    };
  } catch (err) {
    console.warn(
      "vosk model selection fetch failed; using default fr model",
      err,
    );
    return {
      url: DEFAULT_MODEL_URL,
      voiceLang: DEFAULT_VOICE_LANG,
      timbreEnabled: true,
    };
  }
};

const loadSelectedModel = async (): Promise<{
  model: Vosk.Model;
  url: string;
  voiceLang: string;
  timbreEnabled: boolean;
}> => {
  const selected = await resolveModelSelection();
  try {
    return {
      model: await loadModel(selected.url),
      url: selected.url,
      voiceLang: selected.voiceLang,
      timbreEnabled: selected.timbreEnabled,
    };
  } catch (err) {
    if (selected.url === DEFAULT_MODEL_URL) throw err;
    console.warn(
      `vosk model load failed (${selected.url}); falling back to default fr model`,
      err,
    );
    return {
      model: await loadModel(DEFAULT_MODEL_URL),
      url: DEFAULT_MODEL_URL,
      voiceLang: DEFAULT_VOICE_LANG,
      timbreEnabled: selected.timbreEnabled,
    };
  }
};

// 初期化処理
async function init() {
  if (model !== null || voskState.initializing) return;
  voskState.initializing = true;
  try {
    textPrint("loading model...");

    // 権限取得のための素振り
    const s = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: true,
    });
    s.getTracks().forEach((t) => t.stop());

    const loaded = await loadSelectedModel();
    model = loaded.model;
    voskState.lang = loaded.voiceLang;
    voskState.timbreEnabled = loaded.timbreEnabled;
    applyTimbreEnabled();
    console.log("vosk model loaded:", loaded.url);
    voskState.clicked = true;
    textPrint("initialized. click screen once more");
  } catch (err) {
    console.error(err);
    const message = err instanceof Error ? err.message : String(err);
    textPrint(`vosk init failed: ${message}`, {
      timeout: true,
      timeoutDuration: 5000,
    });
  } finally {
    voskState.initializing = false;
  }
}

// ボタンの処理
async function start() {
  if (model === null || voskState.started) return;

  const audioContext = new AudioContext();
  const recognizer = new model.KaldiRecognizer(audioContext.sampleRate);

  // 文章確定時は textPrint を更新
  recognizer.on("result", (event) => {
    if (!isRecognitionActive() || event.event !== "result") return;
    const recognized = event.result.text.trim();
    if (recognized.length === 0) return;
    voskState.text = voskState.text + " " + recognized;
    textPrint(voskState.text.trim());
  });

  // 選択されたマイクをオープン
  const stream = await navigator.mediaDevices.getUserMedia({
    video: false,
    audio: true,
  });

  // WebAudio でノードをつなぐ
  // ScriptProcessorNode は deprecated だが、vosk-browser のサンプルと同じ構成にする。
  const recognizerNode = audioContext.createScriptProcessor(4096, 1, 1);
  const sampleRate = audioContext.sampleRate;
  const burstLengthSamples = Math.max(
    1,
    Math.floor((CONSONANT_BURST_MS / 1000) * sampleRate),
  );
  let previousLevel = 0;
  let burstSamplesRemaining = 0;
  resetConsonantBurst = () => {
    previousLevel = 0;
    burstSamplesRemaining = 0;
  };
  recognizerNode.onaudioprocess = (event) => {
    try {
      // 読み上げ中など認識を止めている間は認識エンジンへ音声を渡さない。
      if (isRecognitionActive()) {
        const input = event.inputBuffer.getChannelData(0);

        if (voskState.timbreEnabled) {
          // 入力レベルから音符のアタックを検出し、子音風のノイズバーストを開始する。
          let sumSquares = 0;
          for (let i = 0; i < input.length; i++) {
            sumSquares += input[i] * input[i];
          }
          const level = Math.sqrt(sumSquares / input.length);
          if (
            burstSamplesRemaining === 0 &&
            level > CONSONANT_ONSET_THRESHOLD &&
            level > previousLevel * 1.8
          ) {
            burstSamplesRemaining = burstLengthSamples;
          }
          previousLevel = level;
        } else {
          previousLevel = 0;
          burstSamplesRemaining = 0;
        }

        // マイク入力をコピーし、ホワイトノイズと（有効時のみ）子音風バーストを加えてから認識エンジンへ渡す。
        const noisy = new Float32Array(input.length);
        for (let i = 0; i < input.length; i++) {
          let value =
            input[i] + (Math.random() * 2 - 1) * NOISE_AMPLITUDE;
          if (voskState.timbreEnabled && burstSamplesRemaining > 0) {
            const envelope = burstSamplesRemaining / burstLengthSamples;
            value +=
              (Math.random() * 2 - 1) *
              CONSONANT_BURST_AMPLITUDE *
              envelope *
              envelope;
            burstSamplesRemaining--;
          }
          noisy[i] = Math.max(-1, Math.min(1, value));
        }
        recognizer.acceptWaveformFloat(noisy, sampleRate);
      }
      // output をゼロフィル（無音化）しておく
      event.outputBuffer.getChannelData(0).fill(0);
    } catch (err) {
      console.error(err);
    }
  };

  // destination までつながないと動かないような・・・？
  const sourceNode = audioContext.createMediaStreamSource(stream);
  // マイク入力をフォルマント強調フィルタに通してから認識エンジンへ渡す。
  let lastNode: AudioNode = sourceNode;
  const createdFilters: BiquadFilterNode[] = [];
  for (const params of FORMANT_FILTERS) {
    const filter = audioContext.createBiquadFilter();
    filter.type = "peaking";
    filter.frequency.value = params.frequency;
    filter.Q.value = params.q;
    filter.gain.value = voskState.timbreEnabled ? params.gain : 0;
    createdFilters.push(filter);
    lastNode.connect(filter);
    lastNode = filter;
  }
  formantFilters = createdFilters;
  applyTimbreEnabled();
  lastNode.connect(recognizerNode);
  recognizerNode.connect(audioContext.destination);

  voskState.started = true;

  console.log("vosk recognition started:", audioContext.sampleRate);
  textPrint("voice recognition start...", {
    timeout: true,
    timeoutDuration: 1000,
  });
}

function speakText(text: string, onEnd?: () => void) {
  const content = text.trim();
  if (content.length === 0) {
    onEnd?.();
    return;
  }
  // 通常クライアントと同じ voice 経路で読み上げる（サーバ送信はしない）。
  void voice({
    text: content,
    lang: voskState.lang,
    gender: voiceState.gender,
    onEnd,
  });
}

const clickWrapper = async () => {
  try {
    if (!voskState.clicked) {
      await init();
    } else {
      await start();
    }
  } catch (err) {
    console.error(err);
    const message = err instanceof Error ? err.message : String(err);
    textPrint(`vosk error: ${message}`, {
      timeout: true,
      timeoutDuration: 5000,
    });
  }
};

canvasSizing();

const button = document.getElementById("wrapper");

button.addEventListener("click", () => {
  void clickWrapper();
});

textPrint("click screen 2 time");

socket.on(
  "voskCtrlFromServer",
  (data: { type: string; flag?: boolean }) => {
    if (data.type === "flag") {
      voskState.voiceFlag = data.flag;
      voskState.recognitionFlag = data.flag;
      if (voskState.voiceFlag) {
        textPrint("voice recognition start", {
          timeout: true,
          timeoutDuration: 1000,
        });
      } else {
        textPrint("voice recognition stop", {
          timeout: true,
          timeoutDuration: 1000,
        });
        voskState.text = "";
      }
    }
  },
);

socket.on("voiceGenderFromServer", (data: { gender?: unknown }) => {
  if (isVoiceGender(data?.gender)) {
    voiceState.gender = data.gender;
  }
});

socket.on("voskModelFromServer", (data: { voiceLang?: unknown }) => {
  if (typeof data?.voiceLang === "string" && data.voiceLang.length > 0) {
    voskState.lang = data.voiceLang;
  }
});

socket.on("voskTimbreFromServer", (data: { enabled?: unknown }) => {
  if (typeof data?.enabled === "boolean") {
    voskState.timbreEnabled = data.enabled;
    applyTimbreEnabled();
  }
});

socket.on("voskCallFromServer", () => {
  const wait = voskState.text.length * 300;
  voskState.recognitionFlag = false;
  if (voskState.voiceFlag && voskState.text.length > 0) {
    speakText(voskState.text);
    voskState.text = "";
    setTimeout(() => {
      erasePrint();
    }, 1000);
  }
  setTimeout(() => {
    voskState.recognitionFlag = true;
  }, wait);
});

// Enter で、それまでに文字起こしした文字列を通常クライアントと同じ voice で読み上げる。
// 読み上げ開始から終了までは音声認識を止める。
// 下矢印は読み上げずに保持文字列を破棄して画面を消去する。
document.addEventListener("keydown", (event) => {
  if (event.isComposing) return;

  if (event.key === "ArrowDown") {
    if (event.repeat) return;
    event.preventDefault();
    voskState.text = "";
    erasePrint();
    return;
  }

  if (event.key !== "Enter" || event.repeat) return;
  event.preventDefault();
  const content = voskState.text.trim();
  if (content.length === 0) return;
  const speechId = ++enterSpeechId;
  voskState.enterSpeaking = true;
  speakText(content, () => {
    if (speechId !== enterSpeechId) return;
    voskState.enterSpeaking = false;
    voskState.text = "";
    erasePrint();
  });
});
