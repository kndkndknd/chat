import { clientState } from "../state";

// charFromClient / clearStringFromClient は、connectFromClient 済みの
// クライアントだけ受け付ける。未登録の接続が STOP などの全体操作を
// 実行できないようにするための入口チェック。
export const isRegisteredClient = (id: string): boolean =>
  clientState.client[id] !== undefined;
