import { socketState, sttState } from "../state";

let button: HTMLButtonElement | null = null;

export const updateSttUI = (): void => {
  if (!button) return;
  const enabled = sttState.enabled;
  const bridgeConnected = sttState.bridgeConnected;
  button.textContent = enabled
    ? bridgeConnected
      ? "STT ON"
      : "STT ON (waiting)"
    : "STT OFF";
  button.setAttribute("aria-pressed", String(enabled));
  button.style.background = enabled
    ? "rgba(200,40,40,0.85)"
    : "rgba(0,0,0,0.7)";
};

export const initSttUI = (): void => {
  if (button) return;
  button = document.createElement("button");
  button.type = "button";
  button.id = "stt-button";
  button.style.cssText = [
    "position:fixed",
    "top:8px",
    "right:8px",
    "z-index:20",
    "padding:6px 10px",
    "font-family:monospace",
    "font-size:12px",
    "color:#fff",
    "background:rgba(0,0,0,0.7)",
    "border:1px solid #fff",
    "border-radius:4px",
    "cursor:pointer",
  ].join(";");
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    const enabled = !sttState.enabled;
    sttState.enabled = enabled;
    socketState.socket?.emit("sttToggleFromClient", { enabled });
    updateSttUI();
  });
  document.body.appendChild(button);
  updateSttUI();
};

// テスト用（DOM なし環境で参照を保持しない）
export const resetSttUIForTest = (): void => {
  button = null;
};
