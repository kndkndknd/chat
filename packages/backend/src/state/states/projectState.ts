// プロジェクトモードは in-memory 管理。サーバー再起動で OFF に戻る。
export const projectState: { enabled: boolean } = {
  enabled: false,
};
