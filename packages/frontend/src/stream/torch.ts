import { TorchCommand } from "../../../../types";
import { streamState, torchState } from "../state";

type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };
type TorchConstraintSet = MediaTrackConstraintSet & { torch?: boolean };

let blinkTimeoutId: number | null = null;
let blinkPhaseOn = false;
let desiredTorch = false;
let appliedTorch: boolean | null = null;
let applyInFlight = false;
let initializedTrack: MediaStreamTrack | null = null;

export const detectTorchSupport = (
  track: MediaStreamTrack | null,
): boolean => {
  if (!track || typeof track.getCapabilities !== "function") {
    return false;
  }
  try {
    const capabilities = track.getCapabilities() as TorchCapabilities;
    return capabilities.torch === true;
  } catch {
    return false;
  }
};

const stopBlinkTimer = (): void => {
  if (blinkTimeoutId !== null) {
    window.clearTimeout(blinkTimeoutId);
    blinkTimeoutId = null;
  }
};

const halfBeatMs = (bpm: number): number | null => {
  if (!Number.isFinite(bpm) || bpm <= 0) return null;
  // 1拍 (60000 / bpm ms) の中で ON/OFF を完了するため、半拍ごとに切り替える。
  return 60000 / bpm / 2;
};

const drainTorchApply = async (): Promise<void> => {
  const track = streamState.videoTrack;
  if (!track) return;

  applyInFlight = true;
  try {
    while (appliedTorch !== desiredTorch) {
      const next = desiredTorch;
      const constraints = {
        advanced: [{ torch: next } as TorchConstraintSet],
      };
      await track.applyConstraints(constraints);
      appliedTorch = next;
    }
  } catch (error) {
    console.error("torch applyConstraints failed:", error);
    stopBlinkTimer();
    torchState.mode = "off";
    torchState.isSupported = false;
    desiredTorch = false;
    appliedTorch = false;
  } finally {
    applyInFlight = false;
    if (appliedTorch !== desiredTorch) {
      void drainTorchApply();
    }
  }
};

const requestTorchApply = (flag: boolean): void => {
  desiredTorch = flag;
  if (!streamState.videoTrack) return;
  if (!applyInFlight) {
    void drainTorchApply();
  }
};

const scheduleNextBlinkToggle = (): void => {
  const delay = halfBeatMs(torchState.bpm);
  if (delay === null) {
    turnOffTorch();
    return;
  }
  blinkTimeoutId = window.setTimeout(() => {
    blinkTimeoutId = null;
    if (torchState.mode !== "blink") return;
    blinkPhaseOn = !blinkPhaseOn;
    requestTorchApply(blinkPhaseOn);
    scheduleNextBlinkToggle();
  }, delay);
};

export const turnOffTorch = (): void => {
  stopBlinkTimer();
  torchState.mode = "off";
  blinkPhaseOn = false;
  requestTorchApply(false);
};

const setSteadyTorch = (): void => {
  stopBlinkTimer();
  torchState.mode = "steady";
  blinkPhaseOn = true;
  requestTorchApply(true);
};

const setBlinkTorch = (bpm: number): void => {
  if (!Number.isFinite(bpm) || bpm <= 0) {
    turnOffTorch();
    return;
  }
  stopBlinkTimer();
  torchState.mode = "blink";
  torchState.bpm = bpm;
  blinkPhaseOn = true;
  requestTorchApply(true);
  scheduleNextBlinkToggle();
};

export const updateTorchBpm = (bpm: number): void => {
  if (!Number.isFinite(bpm) || bpm <= 0) return;
  if (torchState.bpm === bpm) return;
  torchState.bpm = bpm;
  if (torchState.mode !== "blink") return;
  // BPM 変更へ即時追従する。新しい周期の ON から点滅を再開する。
  stopBlinkTimer();
  blinkPhaseOn = true;
  requestTorchApply(true);
  scheduleNextBlinkToggle();
};

export const handleTorchCommand = (cmd: TorchCommand): void => {
  if (!cmd) return;
  if (cmd.mode === "off") {
    turnOffTorch();
    return;
  }
  if (!torchState.isSupported || !streamState.videoTrack) {
    stopBlinkTimer();
    torchState.mode = "off";
    return;
  }
  if (cmd.mode === "steady") {
    setSteadyTorch();
  } else if (cmd.mode === "blink") {
    setBlinkTorch(cmd.bpm);
  }
};

const handleTrackEnded = (): void => {
  stopBlinkTimer();
  torchState.mode = "off";
  torchState.isSupported = false;
  streamState.videoTrack = null;
  appliedTorch = null;
};

export const initTorch = (stream: MediaStream | null): boolean => {
  const track = stream?.getVideoTracks()[0] ?? null;
  streamState.videoTrack = track;
  torchState.isSupported = detectTorchSupport(track);
  torchState.mode = "off";
  torchState.bpm = 60;
  stopBlinkTimer();

  if (track && track !== initializedTrack) {
    initializedTrack = track;
    track.addEventListener?.("ended", handleTrackEnded);
  }
  return torchState.isSupported;
};

/** WebSocket 切断・ページ離脱時に点滅を止めて消灯する。 */
export const cleanupTorch = (): void => {
  turnOffTorch();
};
