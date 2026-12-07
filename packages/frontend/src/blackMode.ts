// ナイトモード用の全画面暗転。
// バックエンドの blackFromServer 受信で有効化し、blackOffFromServer で解除する。
// 単発の BLACK コマンドは現行実装にはない。
let overlay: HTMLDivElement | null = null;
let active = false;

const ensureOverlay = (): HTMLDivElement => {
  if (overlay) return overlay;
  const el = document.createElement("div");
  el.id = "blackOverlay";
  el.style.position = "fixed";
  el.style.top = "0";
  el.style.left = "0";
  el.style.width = "100vw";
  el.style.height = "100vh";
  el.style.backgroundColor = "black";
  // 既存の canvas / video より前面に出して画面全体を覆う。
  el.style.zIndex = "999999";
  el.style.display = "none";
  document.body.appendChild(el);
  overlay = el;
  return el;
};

export const isBlackModeActive = (): boolean => active;

export const enableBlackMode = (): void => {
  const el = ensureOverlay();
  el.style.display = "block";
  active = true;
};

export const disableBlackMode = (): void => {
  if (overlay) {
    overlay.style.display = "none";
  }
  active = false;
};
