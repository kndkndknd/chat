# RECORD / recordEmit 実装ドキュメント

`RECORD` / `REC` / `RECORD AS <name>` による音声・映像のチャンク録画と、
`recordEmit` がクライアントへ送る録画要求、`recordIndex` による PLAYBACK の
再生単位をまとめる。

現在の録画は**時間ではなくチャンク数**で区切る。録画チャンク数は
`RECORD_CHUNK_COUNT = 30`。旧実装の `RECORD_TIMEOUT_MS = 10000` と、
サーバ／フロントの録画終了用 `setTimeout` は使っていない。

## 旧仕様からの変更

| 項目 | 旧仕様 | 現在 |
|---|---|---|
| 録画終了条件 | 10,000ms のタイムアウト | 30 チャンク |
| サーバ → クライアント | `{ timeout: 10000 }` | `{ chunkCount: 30 }` |
| サーバ側の終了処理 | `scheduleRecordEnd()` の `setTimeout` | `recordChunkReceived()` の受信数 |
| フロント側の終了処理 | `startRecord()` の `setTimeout` | `recordChunkSent()` の送信数 |
| 複数要求の扱い | タイマー世代管理で最新のみ有効 | 新しい録画ウィンドウが古いウィンドウを置き換え、古い `recordIndex` のチャンクは数えない |
| STOP 時 | タイマー満了まで `RECORD` が残ることがあった | `execStop` / `stopCmd` でウィンドウと残チャンク数を破棄 |

---

## 1. 概要

- `RECORD` はクライアントのマイク音声とカメラ映像を短いチャンクに分け、
  サーバの `PLAYBACK` バッファへ順次保存する。
- 1 回の録画要求は **30 チャンク**で終了する。
- 録画要求ごとに `recordIndex` を採番し、`PLAYBACK` バッファへ保存する。
  これにより「1 回の録画」単位で再生・退避・復元できる。
- 終了判定はクライアントとサーバの両方でチャンク数を数えて行う。
  - クライアント: `workletBufferFromClient` を送るたびに `recordChunkSent()` で減算し、0 で `flag` を下ろす。
  - サーバ: `workletBufferFromClient` を受けるたびに `recordChunkReceived()` で数え、規定数で `currentState.RECORD = false` にする。
- `STOP` などで録画が途中終了した場合は、サーバの録画ウィンドウと
  フロントの残チャンク数を明示的に破棄する。

> `MEDIARECORD` と `VIDEOBUFFER` は `MediaRecorder` で録画した Blob を
> アップロードする別機能であり、このドキュメントの `recordEmit` 経路とは
> 異なる。詳細は「8. 関連する録画機能」を参照。

---

## 2. 用語

| 用語 | 意味 |
|---|---|
| 録画チャンク | `workletBufferFromClient` 1 回分。音声 `ArrayBuffer`、映像の base64、`source`、`bufferSize`、必要なら `index` を持つ。 |
| 録画ウィンドウ | `recordEmit` / `recordAsOtherEmit` が開始し、30 チャンクまたは停止操作で閉じるサーバ側の状態。 |
| `recordIndex` | `recordEmit` の呼び出しごとに採番される録画セッション ID。PLAYBACK のバッファにだけ付与する。 |
| `flag` | `audioWorkletState.chat.flag[source]`。true の間、その source のチャンクをサーバへ送る。 |
| `source` | 録画先のストリーム名。通常の RECORD は `PLAYBACK`、`RECORD AS` は指定した名前。 |

---

## 3. コマンドと入口

| 入力 | 経路 | 動作 |
|---|---|---|
| `RECORD` / `REC` | `receiveEnter` → `execStreamPreparation` → `recordEmit()` | 全クライアントへ録画要求。`recordIndex` を採番して `PLAYBACK` へ保存。 |
| `<index> RECORD` / `<n,m> RECORD` / `<n-m> RECORD` | `splitSpace` → `numTarget` → `recordEmit(target)` | 指定 index の端末だけに録画要求。 |
| `RECORD AS <name>` | `splitSpace` → `recordAsOtherEmit(name)` | 指定名のストリームへ録画。`currentState.RECORD` が false なら開始、true なら停止。現在のコマンド経路は全端末へ送る。 |
| `RECORD+...` | `splitPlus` | 旧 PLUS 経路。`recordReqEmit` を直接呼び、`recordIndex` とサーバ録画ウィンドウを作らない（注意点参照）。 |
| `STOP` / `STOP ALL` | `execStop` / フロント `stopCmd` | 録画ウィンドウと残チャンク数を破棄する。 |
| `PLAYBACK` / `PLAYBACK <index>` | `execStreamPreparation` / `splitPlaybackWithIndex` → `execStream` | 録画した PLAYBACK バッファを再生する。`<index>` 指定時は `recordIndex` 単位で再生する。 |
| `MEDIARECORD` | `receiveEnter` → `mediaRecReqEmit` | `MediaRecorder` で約 5 秒録画し、Blob をアップロードする別機能。 |
| `VIDEOBUFFER` | `cmdList` → `cmdFromServer` | `MediaRecorder` で 10 秒録画し、Redis に直近 1 本を保持する別機能。 |

`<index> RECORD` の index は `clientState.client[id].index` と照合される。
`RECORD` 単体は全端末、数値指定の `RECORD` は指定端末だけが録画対象になる。

---

## 4. 全体フロー

```
操作端末
  │ RECORD / REC
  ▼
receiveEnter
  └─ execStreamPreparation("RECORD", id)
       └─ recordEmit(target?, textPrint?)
            ├─ currentState.RECORD = true
            ├─ startRecordWindow("PLAYBACK", index)
            ├─ recordReqEmit({
            │    source: "PLAYBACK",
            │    chunkCount: 30,
            │    index,
            │    textPrint
            │  }, target?)
            └─ recordIndex++

クライアント
  recordReqFromServer
    ├─ flag["PLAYBACK"] = true
    ├─ recordIndex.PLAYBACK = index
    └─ remaining = chunkCount (30)

  chatWorklet / chatScriptProcessor
    ├─ socket.emit("workletBufferFromClient", {
    │    audio, video, source: "PLAYBACK", bufferSize, index
    │  })
    └─ recordChunkSent("PLAYBACK")
         └─ remaining-- → 0 で flag["PLAYBACK"] = false

サーバ
  workletBufferFromClient
    ├─ recordChunkReceived(clientId, source, index)
    ├─ streamsRedis.push("PLAYBACK", { ...buffer, recordIndex: index })
    └─ 端末ごとの受信数が 30 に達したら currentState.RECORD = false
```

---

## 5. サーバ側仕様

### 5.1 `recordEmit(target?, textPrint?)`

実装: `packages/backend/src/stream/recordEmit.ts`

- `currentState.RECORD = true` にする。`currentState.RECORD` による開始ガードは
  現在コメントアウトされており、呼ばれるたびに新しい録画を開始する。
- 現在の `recordIndex` を取得し、`startRecordWindow("PLAYBACK", index)` で
  30 チャンクの録画ウィンドウを開始する。
- `recordReqEmit` で次の payload を送る。
  - `source: "PLAYBACK"`
  - `chunkCount: RECORD_CHUNK_COUNT`（30）
  - `index`: 録画セッション ID
  - `textPrint`: `textPrint ?? true`（target 指定時のみ明示。省略時はフロントで true 扱い）
- `target` がある場合は `io.to(target)`、ない場合は `io.emit` で全クライアントへ送る。
- emit 後に `recordIndex++` する。
- `cmdState.VOICE` に対象端末があれば、`voiceEmit("RECORD", element)` で読み上げる。
- コマンド入口の `execStreamPreparation` も、`recordEmit()` の後に
  `voiceEmit("RECORD", id)` を呼ぶ（入力端末向けの読み上げ）。

### 5.2 `recordAsOtherEmit(source, target?)`

- `currentState.RECORD` が false のとき:
  - `currentState.RECORD = true`
  - `startRecordWindow(source)`（`index` なし）
  - `pushStateStream(source)` で動的ストリームを登録
  - `recordReqEmit({ source, chunkCount: 30 }, target?)` を送信
  - `cmdState.VOICE` へ `voiceEmit(source, element)`
- `currentState.RECORD` が true のとき:
  - 録画ウィンドウを閉じ、`currentState.RECORD = false`
  - クライアントへ明示的な停止要求は送らない。クライアントは自分の
    30 チャンク到達で停止する。

通常の RECORD と違い、`recordAsOtherEmit` は `recordIndex` を採番しない。
`RECORD AS` で保存したチャンクは `PLAYBACK` ではなく指定名のストリームへ入る。
`TIMELAPSE` は新規記録しないため、`recordAsOtherEmit("TIMELAPSE")` は何もせず戻る。

### 5.3 録画ウィンドウとチャンクカウント

`RecordWindow` は次を保持する。

| フィールド | 内容 |
|---|---|
| `source` | 録画対象のストリーム名 |
| `index` | PLAYBACK のときの `recordIndex`。それ以外は undefined |
| `chunkCount` | 終了チャンク数（30） |
| `received` | クライアント ID ごとの受信チャンク数 `Map<string, number>` |

`recordChunkReceived(clientId, source, index?)` の動作:

1. 録画ウィンドウが無ければ何もしない。
2. `source` が一致しなければ数えない。
3. ウィンドウに `index` がある場合、受信チャンクの `index` が一致しなければ数えない
   （新しい録画要求後に届いた古い `recordIndex` のチャンクを除外する）。
4. クライアントごとの受信数を 1 増やす。
5. そのクライアントの受信数が 30 に達したら、録画ウィンドウを閉じて
   `currentState.RECORD = false` にする。

全端末へ録画要求した場合でも受信数を合算しない。各端末が個別に 30 個へ
到達するのを待ち、最初に到達した端末でサーバ側のミラー状態を閉じる。
実際に録画を止めるのは各クライアント自身である。

### 5.4 途中停止

`cancelRecordWindow()` は録画ウィンドウを破棄して `currentState.RECORD = false` にする。

- `recordAsOtherEmit` の停止分岐
- `STOP` などの `execStop`（`packages/backend/src/cmd/execStop.ts`）

`STOP` でクライアントが 30 チャンク未満のまま送信をやめても、サーバ側の
録画状態が残らないようにしている。サーバ起動時も `resetRuntimeStreamState()` で
`currentState.RECORD = false` に初期化される。

### 5.5 `recordIndex` の採番と復元

- `recordIndex` は `recordEmit.ts` のモジュールローカル変数。
- 録画要求のたびに現在値を payload へ載せ、送信後に 1 増やす。
  全端末へ送る場合も 1 回の `recordEmit` で 1 つの `recordIndex` を共有する。
- プロセス再起動で 0 に戻ると Redis に残る過去のバッファと衝突するため、
  起動時に `streamsRedis.getMaxRecordIndex("PLAYBACK")` の最大値 + 1 から再開する。
  Redis 読み取りに失敗した場合は 0 にフォールバックする。
- `recordIndex` は PLAYBACK の `buffStateType.recordIndex` として Redis に保存される。
- `PLAYBACK <index>` は `getPositionsByRecordIndex()` で同じ `recordIndex` の
  バッファだけをタイムスタンプ昇順に取得し、`recordCursor` で再生位置を進める。
- Mongo 退避・`YESTERDAY` 復元でも `recordIndex` をセッションのキーとして使う。

詳細は [redis.md](./redis.md) の「`recordIndex` フィールド」を参照。

### 5.6 Redis 保存先

`packages/backend/src/stream/audioWorklet/workletBufferFromClient.ts`

| source | 保存先 | `recordIndex` |
|---|---|---|
| `PLAYBACK` | `streams:PLAYBACK:buff` | あり（payload に index がある場合） |
| `TIMELAPSE` | 保存しない（既存バッファのみ再生） | なし |
| `CHAT` | `chats` 経由でチャット処理 | なし |
| その他（`RECORD AS`） | `streams:<source>:buff` | なし |

`PLAYBACK` のチャンクは `streamsRedis.push("PLAYBACK", { ...buffer, recordIndex })`
で保存され、`incrementIndex("PLAYBACK")` でストリーム全体の書き込み位置を進める。

---

## 6. フロントエンド仕様

### 6.1 `recordReqFromServer`

実装: `packages/frontend/src/stream/socketFromServer/recordReqFromServer.ts`

受信する payload:

```ts
{
  source: string;
  chunkCount: number;
  index?: number;
  textPrint?: boolean;
}
```

処理:

- `source` が文字列でない、`chunkCount` が有限数でない、または 0 以下なら無視する。
- `chunkCount` は `Math.floor()` して整数にする。
- `source === "PLAYBACK"` なら `audioWorkletState.chat.recordIndex.PLAYBACK` を
  `index` に更新する。
- `recordChunkStates[source] = { remaining: chunkCount }` を保存する。
- `audioWorkletState.chat.flag[source] = true` にして録画を開始する。
- **`setTimeout` は使わない。**

`recordChunkStates` は source ごとに残チャンク数を持つ。同じ source に新しい
録画要求が届いた場合は、古い残数を新しい `chunkCount` で上書きする。

### 6.2 チャンク送信

チャンクを実際に送るのは次の 2 経路。

| 経路 | ファイル | 特徴 |
|---|---|---|
| AudioWorklet | `packages/frontend/src/audioWorklet/chatWorklet.ts` | 通常のブラウザ。`length = 8192` frames。 |
| ScriptProcessor | `packages/frontend/src/scriptProcessor/chatScriptProcessor.ts` | SnowLeopard など旧環境のフォールバック。 |

どちらも `socket.emit("workletBufferFromClient", ...)` の直後に
`recordChunkSent(source)` を呼ぶ。

`recordChunkSent(source)` の動作:

1. その source の `recordChunkStates` が無ければ何もしない。
2. `remaining` を 1 減らす。
3. 0 より大きければ継続。
4. 0 になったら state を削除し、`flag[source] = false` にして録画終了。

### 6.3 送信間隔と 30 チャンクの目安

AudioWorklet のバッファは 8192 frames。`chatWorklet.ts` の
`SEND_INTERVAL_BUFFERS = 2` により、CHAT / TIMELAPSE が無効なときは
2 バッファに 1 回送信する。

| 条件 | 送信間隔（44.1kHz 換算の目安） | 30 チャンクの目安 |
|---|---|---|
| PLAYBACK のみ（AudioWorklet） | 8192 × 2 frames ≒ 371ms | 約 11.1 秒 |
| CHAT / TIMELAPSE も有効（AudioWorklet） | 8192 frames ≒ 186ms | 約 5.6 秒 |
| ScriptProcessor（8192 frames） | 8192 frames ≒ 186ms | 約 5.6 秒 |

実際のサンプルレート、AudioContext の状態、ブラウザの負荷で変動する。
**録画の終了条件は経過時間ではなく、送信したチャンク数 30 個**である。

`CHAT` / `TIMELAPSE` は送信後にフラグを下ろす既存動作があるため、これらを
録画対象にする場合はチャンク数とフラグの扱いが通常の PLAYBACK と異なる。

### 6.4 停止時のクリア

`packages/frontend/src/cmd/stopCmd.ts`

- `STOP` 受信時は `audioWorkletState.chat.flag` をすべて false にする。
- `clearRecordChunkStates()` で source ごとの残チャンク数をすべて破棄する。

### 6.5 RECORD 表示

`packages/frontend/src/socket.ts` の `recordReqFromServer` ハンドラは、
`textPrint` が true（undefined を含む）ならキャンバスに `RECORD` と表示する。

表示時間は `chunkCount * 500ms` として計算する。30 チャンクなら約 15 秒。
これは**表示だけの目安**であり、録画終了条件ではない。

---

## 7. メッセージ仕様

### 7.1 サーバ → クライアント

イベント: `recordReqFromServer`

| フィールド | 型 | 必須 | 内容 |
|---|---|---|---|
| `source` | string | ○ | `PLAYBACK` または `RECORD AS` のストリーム名 |
| `chunkCount` | number | ○ | 録画するチャンク数。通常 30 |
| `index` | number | - | PLAYBACK の録画セッション ID |
| `textPrint` | boolean | - | `RECORD` 表示の有無。undefined は true 扱い |

送信実装: `packages/backend/src/socket/ioEmit.ts` の `recordReqEmit`
（`target` が undefined なら全端末、指定時は `io.to(target)`）。

### 7.2 クライアント → サーバ

イベント: `workletBufferFromClient`

| フィールド | 型 | 内容 |
|---|---|---|
| `audio` | ArrayBuffer | Float32 の音声フレーム |
| `video` | string | base64 化した映像 |
| `source` | string | `PLAYBACK` など |
| `bufferSize` | number | フレーム数 |
| `index` | number | PLAYBACK の `recordIndex`（PLAYBACK 時のみ） |

サーバは `isWorkletData()` で `source` が `CHAT` または `streamList` に含まれること、
音声サイズ、映像サイズ、`bufferSize`、`index` の有限性を検証する。

---

## 8. 関連する録画機能

| 機能 | 方式 | 録画長 | 保存先 | `recordEmit` との関係 |
|---|---|---|---|---|
| `RECORD` / `REC` | AudioWorklet のチャンク | 30 チャンク | Redis `PLAYBACK` | `recordEmit` 本体 |
| `RECORD AS <name>` | AudioWorklet のチャンク | 30 チャンク | Redis `<name>` | `recordAsOtherEmit` |
| `MEDIARECORD` | `MediaRecorder` | 約 5 秒 | `mediaUploadFromClient` → サーバ | 別経路。`recordIndex` なし |
| `VIDEOBUFFER` | `MediaRecorder` | 10 秒 | Redis `videoBuffer:*` | 別経路。[videoBuffer.md](./videoBuffer.md) |
| `PLAYVIDEOBUFFER` | `MediaRecorder` の Blob 再生 | - | Redis の直近 1 本 | 録画ではなく再生 |
| `TIMELAPSE` | 記録しない | - | 既存の Redis `TIMELAPSE` のみ再生 | 定期収集は廃止 |

`MEDIARECORD` と `VIDEOBUFFER` は `MediaRecorder` の Blob を扱うため、
`workletBufferFromClient` の 30 チャンク管理とは独立している。

---

## 9. 顔検出・シナリオとの関係

`packages/backend/src/scenario/faceDetectScenario.ts`

- 顔認識時に `recordEmit(detectedClientId, false)` を呼び、検出端末へ
  30 チャンクの録画要求を送る。
- `textPrint = false` のため、この経路では `RECORD` テキストを表示しない。
- 録画開始時点ではストリームを停止せず、20 秒の多重実行ガード終了時に
  `execStop("all")` を実行する。
- 20 秒ガード終了時に 30 チャンクへ到達していなければ、`execStop` 経由で
  サーバ側の録画ウィンドウを閉じる。
- `neutral` / `surprised` と `sad` / `angry` / `fearful` / `disgusted` では CHAT と PLAYBACK を
  開始するが、これは録画完了を待たない。`happy` は WebRTC 通話と CHAT を同時に開始する。

詳細は [faceDetect.md](./faceDetect.md)、[webRtcCall.md](./webRtcCall.md) を参照。

---

## 10. 実装ファイル

### バックエンド

| ファイル | 役割 |
|---|---|
| `packages/backend/src/stream/recordEmit.ts` | `recordEmit` / `recordAsOtherEmit` / `RECORD_CHUNK_COUNT` / `recordIndex` / 録画ウィンドウ |
| `packages/backend/src/stream/audioWorklet/workletBufferFromClient.ts` | 受信チャンクの保存と `recordChunkReceived` 呼び出し |
| `packages/backend/src/socket/ioEmit.ts` | `recordReqEmit`（`recordReqFromServer` の送信） |
| `packages/backend/src/cmd/execStreamPreparation.ts` | `RECORD` / `REC` の入口 |
| `packages/backend/src/cmd/splitSpace/numTarget.ts` | `<index> RECORD` の入口 |
| `packages/backend/src/cmd/splitSpace/index.ts` | `RECORD AS` の入口 |
| `packages/backend/src/cmd/splitPlus.ts` | `RECORD+...` の旧経路 |
| `packages/backend/src/cmd/execStop.ts` | 停止時の `cancelRecordWindow` |
| `packages/backend/src/scenario/faceDetectScenario.ts` | 顔認識時の録画要求 |
| `packages/backend/src/redis/streamsRedis.ts` | `recordIndex` の保存・検索・再生カーソル |

### フロントエンド

| ファイル | 役割 |
|---|---|
| `packages/frontend/src/stream/socketFromServer/recordReqFromServer.ts` | 録画要求の受信、残チャンク数、`recordChunkSent` / `clearRecordChunkStates` |
| `packages/frontend/src/audioWorklet/chatWorklet.ts` | AudioWorklet 経由のチャンク送信と `recordChunkSent` |
| `packages/frontend/src/scriptProcessor/chatScriptProcessor.ts` | ScriptProcessor 経由のチャンク送信と `recordChunkSent` |
| `packages/frontend/src/socket.ts` | `recordReqFromServer` ハンドラ、`RECORD` 表示 |
| `packages/frontend/src/cmd/stopCmd.ts` | STOP 時のフラグ・残チャンク数クリア |
| `packages/frontend/src/state/webAudio/audioWorkletState.ts` | `flag` / `recordIndex` の状態 |

---

## 11. テスト

| テスト | 内容 |
|---|---|
| `packages/backend/test/stream/recordEmit.test.ts` | 30 チャンクで `RECORD` が false になる / 古い `recordIndex` を数えない / 端末ごとに数える / `RECORD AS` の開始・停止 |
| `packages/frontend/test/stream/socketFromServer/recordReqFromServer.test.ts` | 30 チャンクで停止 / 新しい要求でカウントをリセット / 不正な `chunkCount` を無視 |
| `packages/backend/test/stream/audioWorklet/workletBufferFromClient.test.ts` | 受信チャンクの保存と source 検証 |
| `packages/backend/test/cmd/execStopCommand.test.ts` | STOP 経由の停止処理 |

実行例:

```sh
pnpm -F backend exec vitest run test/stream/recordEmit.test.ts
pnpm -F frontend exec vitest run test/stream/socketFromServer/recordReqFromServer.test.ts
```

---

## 12. 注意点

- サーバ側の `currentState.RECORD` は、**いずれかの端末**が 30 チャンクへ
  到達した時点で false になる。全端末の完了を待つ状態ではない。
  実際の録画停止は各クライアントが自分の 30 チャンクで行う。
- クライアントが 30 チャンク未満で送信を止め、かつ `STOP` / `STOP ALL` も
  発行されない場合、サーバ側の録画ウィンドウが残ることがある。次の録画要求または
  `STOP` / `STOP ALL` で解消する。
- `STOP PLAYBACK` などの部分停止は `execStop` を通らないため、録画ウィンドウを
  閉じない。録画を止める場合は `STOP` / `STOP ALL` を使う。
- フロントの `recordChunkSent` は送信試行ごとにカウントする。WebSocket 切断中は
  `SocketFacade.emit` が送信を破棄するため、サーバの受信数とずれる可能性がある。
- `recordAsOtherEmit` の手動停止はサーバ側の録画ウィンドウを閉じるだけで、
  クライアントへ即時停止を通知しない。クライアントは自分の 30 チャンクで停止する。
- `splitPlus` の `RECORD+...` は `recordEmit` を通らず `recordReqEmit` を直接呼ぶ。
  `recordIndex` の採番とサーバ側録画ウィンドウの開始を行わないため、
  通常の `RECORD` とは `PLAYBACK` のグルーピングが異なる。
- `<index> RECORD` で存在しない index を指定すると、`numTarget` 経由で
  `recordEmit(undefined)` が呼ばれ、全端末への録画要求になる（既存挙動）。
- 録画チャンク数を変更する場合は `RECORD_CHUNK_COUNT` を変更する。フロントは
  サーバから受け取った `chunkCount` を使うため、フロント側に 30 という
  固定値を置く必要はない。

---

## 13. 関連ドキュメント

- [redis.md](./redis.md) — `recordIndex`、PLAYBACK バッファ、Mongo 退避・復元
- [Timer.md](./Timer.md) — 録画チャンク数と関連タイマー
- [faceDetect.md](./faceDetect.md) — 顔認識時の録画要求
- [webRtcCall.md](./webRtcCall.md) — 顔認識・WebRTC シナリオ内の録画要求
- [videoBuffer.md](./videoBuffer.md) — `VIDEOBUFFER` / `PLAYVIDEOBUFFER`（MediaRecorder 系）
- [WebSocket.md](./WebSocket.md) — WebSocket イベント一覧
