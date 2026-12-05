// 端末ごとの永続 ID。FACEDETECT の保存キーを IP アドレスから切り離すために使う。
// localStorage が使えない環境では undefined を返し、サーバー側は従来の
// IP + URL パスへフォールバックする。
const DEVICE_ID_KEY = "chat.deviceId";
const MAX_DEVICE_ID_LENGTH = 128;

let cachedDeviceId: string | undefined | null = null;

const createDeviceId = (): string => {
  const cryptoObj = globalThis.crypto as
    | { randomUUID?: () => string }
    | undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
};

export const getDeviceId = (): string | undefined => {
  if (cachedDeviceId !== null) return cachedDeviceId;

  try {
    const storage = window.localStorage;
    const saved = storage.getItem(DEVICE_ID_KEY);
    if (saved && saved.length <= MAX_DEVICE_ID_LENGTH) {
      cachedDeviceId = saved;
      return saved;
    }

    const created = createDeviceId();
    storage.setItem(DEVICE_ID_KEY, created);
    cachedDeviceId = created;
    return created;
  } catch {
    // プライベートモード等で localStorage に触れない場合は端末IDを送らない。
    cachedDeviceId = undefined;
    return undefined;
  }
};
