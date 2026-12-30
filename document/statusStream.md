# ステータス配信 (`statusStream`)

## 概要

`CLIENT STATUS` / `STREAM STATUS` / `TOTAL STATUS` の内容を構造化データとして
WebSocket 購読者へ push する仕組み。既存の STATUS コマンド（文字列を入力端末へ返す）
は変更せず、監視用ツール（status-tui など）向けに別イベントで配信する。

## 実装構成

| ファイル | 役割 |
|---|---|
| `packages/backend/src/cmd/status.ts` | `StatusData` / `StatusSnapshot` 型、`collectStatusData()` |
| `packages/backend/src/socket/statusStream.ts` | 購読者管理、変化検知、配信 |
| `packages/backend/src/socket/IoFacade.ts` | observer の登録と broadcast 除外 |
| `packages/backend/src/socket/wsServer.ts` | 購読イベントの受信、close 時の解除 |
| `packages/backend/test/socket/statusStream.test.ts` | 変化検知・配信の単体テスト |
| `packages/backend/test/socket/IoFacade/emit.test.ts` | observer の broadcast 除外テスト |

## WebSocket プロトコル

既存の `/ws` のメッセージ形式 `{ "type": <event>, "data": <payload> }` を使う。

| 方向 | type | data |
|---|---|---|
| クライアント → backend | `statusSubscribeFromClient` | なし |
| クライアント → backend | `statusUnsubscribeFromClient` | なし |
| backend → クライアント | `statusFromServer` | `StatusSnapshot` |

```ts
type StatusData = {
  clients: ClientStatus[];
  streams: StreamStatus[];
  global: GlobalStatus;
};

type StatusSnapshot = StatusData & {
  revision: number;    // 内容が変わるたびに +1
  generatedAt: number; // 内容が変化した時刻（epoch ms）
};
```

- `clients` / `streams` / `global` は `cmd/status.ts` の
  `collectClientStatuses()` / `collectStreamStatuses()` / `collectGlobalStatus()` の結果。
- `data` が不要な `statusSubscribeFromClient` / `statusUnsubscribeFromClient` は
  ペイロードを検証しない。

## 購読と配信

1. クライアントが `statusSubscribeFromClient` を送る。
2. backend はその接続を observer として扱い（`IoFacade.markObserver`）、
   購読者に追加して現在のスナップショットを1回送る。
3. 購読者がいる間、既定 150ms 間隔で `collectStatusData()` の結果を
   前回のスナップショットと比較（JSON 文字列）し、変化があれば
   `revision` を進めて全購読者へ `statusFromServer` を送る。
4. `statusUnsubscribeFromClient` または接続の close で購読を解除する。
   購読者が 0 人になると比較タイマーを停止する。

- 比較間隔は環境変数 `STATUS_STREAM_INTERVAL_MS` で変更できる
  （未指定・20 未満・数値でない場合は既定 150ms）。
- 購読者への送信は `ioState.io.to(id).emit("statusFromServer", snapshot)` のみ。
- 変更箇所ごとのフックではなくスナップショット比較にしているため、
  既存の state 更新箇所を変更せずに全項目の変化を拾える。
- 購読直後に変化が無ければ、直前のスナップショット（同じ revision / generatedAt）を送る。

## observer の扱い

- `connectFromClient` を送らないため `clientState.client` には登録されず、
  `CLIENT STATUS` や各コマンドの対象に現れない。
- `IoFacade.markObserver(id)` された接続は `IoFacade.emit()` の
  broadcast（音声・映像・文字列など）から除外される。
- `to(id).emit()` は observer にも届くため、ステータス配信には影響しない。
- `IoFacade.removeClient(id)` で observer 登録も解除される。

## 制限事項

- `/ws` は通常クライアントと同様、認証を行わない。接続できる相手は誰でも購読できる。
- `generatedAt` は内容が変化した時刻。購読直後に変化が無い場合は前回変化時の値になる。
- スナップショットの型は status-tui 側にも手動で定義している（別リポジトリのため）。
  項目を追加・変更する場合は両方を更新する。
