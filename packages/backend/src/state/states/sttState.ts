// STT の実行時状態。接続状態に依存する一時データのため Redis には永続化しない。
export const sttState = {
  // STT を ON にしている通常クライアントの ID
  enabledClients: new Set<string>(),
  // backend /ws へ接続中の whisper-bridge のクライアント ID
  bridgeClientId: null as string | null,
};
