# 顔認識（face-api.js）実装ドキュメント

`face-api.js` を用いたフロント側のリアルタイム顔検出・正面判定と、それを通知として受け取るバックエンドのシナリオ再生（`faceDetectScenario`）の実装説明。

- 顔検出はクライアント（ブラウザ）側で実行する。**個人識別は行わず**、顔の有無と向き（正面度）だけを扱う。
- 正面判定が `FRONTAL_CONFIRM_MS = 200ms` 継続した時点でサーバーへ通知し、サーバーは録画済みの過去映像（PLAYBACK）を再生するシナリオを走らせる。

---

## 全体アーキテクチャ

```
【バックエンド】                                【フロントエンド】

connectFromClient 成功 / FACEDETECT コマンド
  └─ emitClientSettings(id) ───────────────> socket.ts
        clientSettingsFromServer                │
        { facedetection, hanged }               ├─ facedetection true  → initFaceDetection()
                                                └─ facedetection false → stopFaceDetection()
                                                        │
                                                        ▼
                                                 face-api.js 検出ループ（推論・描画後 300ms 待ち）
                                                        │
                                          正面判定が 200ms 継続（frontalSince）
                                                        │
                                                        ▼ emit + 1フレーム表示
faceDetectFromClient <──────────────────────────────────┘
  { x, width, height }
  │
  ├─ countersRedis.increment("faceDetect")（非同期）
  │
  ▼
faceDetectScenario(id)
  ├─ 全ストリーム停止（execStop）
  ├─ CHAT 開始（検出端末へ chatReqEmit）
  ├─ recordEmit(id, false)          … 検出端末に録画リクエスト
  ├─ playFirstBuffer（recent）      … 検出端末で過去映像を再生
  ├─ 15秒後 playRestBuffers（today のみ。yesterday は現在無効）
  ├─ 40秒後 stopStream（全ストリーム停止）
  └─ 60秒後 M5 rotation 停止
```

---

## モデルファイル

`packages/frontend/public/models/` に配置し、ビルド時に `packages/backend/static/models/` へコピーされる（static 側も git 管理されている）。

- `tiny_face_detector_model-*` — 顔検出
- `face_landmark_68_tiny_model-*` — 68点ランドマーク
- `face_expression_model-*` — 表情認識（**現状ロード・推論のみで結果は未使用**）

URI は `MODEL_URL = "/models"`。Vite dev では `public/models`、ビルド後は Express の static 配信（`static/models`）から取得する。

---

## フロントエンド実装

### `packages/frontend/src/faceApi/index.ts`

#### 定数

| 定数 | 値 | 意味 |
| --- | --- | --- |
| `MODEL_URL` | `/models` | モデル配信パス |
| `FRONTAL_RATIO` | `0.4` | 顔の向きの許容範囲（正面±40%） |
| `FRONTAL_CONFIRM_MS` | `200` | 正面判定の継続確認時間 |
| `DETECT_INTERVAL_MS` | `300` | 推論・描画完了後の待ち時間（実周期は推論・描画時間＋300ms） |
| `SNAPSHOT_DURATION_MS` | `1000` | スナップショットの表示時間 |

#### モジュール状態

```ts
let overlayCanvas: HTMLCanvasElement | null = null;
let active = false;
let modelsLoaded = false;
let wasFrontal = false;        // 正面継続を確定済みか
let frontalSince: number | null = null; // 正面と判定され始めた時刻

let snapshotOverlay: HTMLCanvasElement | null = null;
let snapshotTimer: ReturnType<typeof setTimeout> | null = null;

let faceDetectBlockedUntil = 0;
```

#### `initFaceDetection()`

1. `active === true` なら早期 return（二重起動ガード）。ただし `active` はモデルロード完了後に true になるため、ロード中の再呼び出しは防げない。
2. 初回のみ 3 つのモデルを `Promise.all` で並列ロードし、`modelsLoaded = true`。
3. `<canvas id="faceCanvas">` を生成し `#wrapper` に追加（`position:absolute; z-index:3; pointer-events:none`）。
4. `active = true` にし、`detectLoop()` を開始。

`stopFaceDetection()` がモデルロード中に呼ばれた場合も、ロード完了後に `active = true` となりループが開始される。

#### `detectLoop()`

`setTimeout(() => detectLoop(), DETECT_INTERVAL_MS)` による疑似ループ。推論・描画処理が終わってから 300ms 待つため、実際の検出周期は「推論・描画時間 + 300ms」になる。

1. **ブロック中**: `Date.now() < faceDetectBlockedUntil` の間は推論（`detectAllFaces`）も emit も行わず、キャンバスをクリアして次のループへ。
2. `video.readyState >= 2 && video.videoWidth > 0` のとき検出を実行:

   ```ts
   faceapi
     .detectAllFaces(video, new faceapi.TinyFaceDetectorOptions())
     .withFaceLandmarks(true)
     .withFaceExpressions();
   ```

3. 結果を `window.innerWidth / innerHeight` にリサイズし、キャンバスをクリア。
4. 顔が 1 つ以上あれば `drawFaceLandmarks` で描画し、**先頭の顔 `resized[0]` のみ**を判定に使う。

検出対象は `#video`（`index.html` では `display:none`）。`initVideo()` が `play()` し、`initVideoStream()` が `srcObject` を設定する。認識成立時のみ `showCapturedFrame()` が1フレームを表示する。

#### 正面判定

```ts
const leftJaw = positions[0];   // 左の顎
const rightJaw = positions[16]; // 右の顎
const noseTip = positions[30];  // 鼻先
const faceCenterX = (leftJaw.x + rightJaw.x) / 2;
const halfFaceWidth = (rightJaw.x - leftJaw.x) / 2;
const frontalOffset = (noseTip.x - faceCenterX) / halfFaceWidth; // 中央=0、真横=±1
```

`Math.abs(frontalOffset) <= FRONTAL_RATIO (0.4)` なら正面とみなす。

#### ブランチごとの処理

- **正面**:
  - `wasFrontal === false` のとき、`frontalSince` が未設定なら現在時刻を記録するだけ（確定はまだしない）。
  - すでに `frontalSince` があり、`Date.now() - frontalSince >= FRONTAL_CONFIRM_MS` なら**認識成立**:
    1. `faceDetectFromClient` を `{x, width, height}` で送信（`detection.box` の値。`y` は送らない）
    2. `showCapturedFrame()` でカメラ映像を1フレームだけ全画面に1秒間表示
    3. `wasFrontal = true`
- **正面から外れている**: `wasFrontal = false`、`frontalSince = null`。
- **顔がない**: `wasFrontal = false`、`frontalSince = null`。
- **映像が未準備**: 何もせず次のループへ。

正面が `FRONTAL_CONFIRM_MS` 未満で途切れた場合（横を向いた・顔が消えた）は `frontalSince` が破棄され、認識成立しない。

#### スナップショット (`#faceSnapshot`)

- 認識成立の瞬間に `video` の1フレームを `drawImage` で canvas に取り込み、全画面表示する。
- アスペクト比を保って contain 配置、背景は黒。`SNAPSHOT_DURATION_MS = 1000ms` 後に非表示。
- `hideCapturedFrame()` はタイマーと表示をクリアする。

#### `blockFaceDetection(durationMs)`

- `faceDetectBlockedUntil = Date.now() + durationMs` を設定し、その間は検出・emit を停止する。
- 呼び出し元は `socket.ts` の `faceDetectBlockFromServer` ハンドラだが、**サーバー側の emit は現在コメントアウトされている**ため実際には発火しない（後述）。

#### `stopFaceDetection()`

- `active = false`、`wasFrontal = false`、`frontalSince = null` にしてループを終了させる。
- スナップショットを停止し、`overlayCanvas` をクリア。
- モデルと DOM 要素は再起動高速化のため保持する。

---

## 起動条件

`clientState.client[id].facedetection` は、接続時の URL パス判定と `FACEDETECT` コマンドの両方で切り替わる
（旧実装の `personDetectState.flag` との AND は廃止済み）。

| 起動条件 | `facedetection` | 備考 |
| --- | --- | --- |
| URL `/1` `/2` `/3` | `false` | 以前は `/1`,`/2` で有効化していたが、`connectFromClient.ts` でコメントアウト済み |
| URL に `face` を含む（例: `/face`） | `true` | `clientMode === "client"` かつ `data.urlPathName.includes("face")` |
| `noStream`（clientMode） | `false` | |
| その他の client | `false` | |
| `FACEDETECT` コマンド | 現在値を反転して保存 | コマンドを入力した端末のみ。OFF の端末では1回目で起動、2回目で停止 |

`FACEDETECT` の保存値がある場合、上記の URL / clientMode の既定値より優先される。

- `app.ts` の `app.get("/:name")` が index.html を返すため、`/face` でアクセスした端末は自動的に顔認識対象になる。
- 接続成立直後に `emitClientSettings(id)` が現在値を送信し、フロントの `clientSettingsFromServer` ハンドラが
  `initFaceDetection()` / `stopFaceDetection()` を切り替える。
- `FACEDETECT` は `receiveEnter` のコマンド判定に追加し、`execEnter` で `clientState.client[id].facedetection` を反転して `clientState.faceDetectCommand` に保存してから `emitClientSettings(id)` を呼ぶ。結果は `FACEDETECT true/false` として入力端末へ `stringEmit` する。
- `clientState.faceDetectCommand` は `createPersistedState` で Redis の `state:faceDetectCommand` に保存される。再接続時は `connectFromClient` が保存値を URL 既定値より優先して復元する。
- 保存キーは IP アドレスと URL パスの組。IP が変わった場合や、同じ IP・同じパスの複数端末は同じ状態を共有する。

---

## バックエンド実装

### `cmd/receiveEnter.ts` / `cmd/execEnter.ts`（`FACEDETECT`）

- `receiveEnter` のコマンド判定に `FACEDETECT` を追加。
- `execEnter` で `clientState.client[id].facedetection` を反転し、`emitClientSettings(id)` で `clientSettingsFromServer` を送信する。
- 未登録クライアントには `FACEDETECT: client is not registered` を返す。
- 結果は `FACEDETECT true/false` として入力端末へ `stringEmit` する。

### `clientSetting/faceDetectPersistence.ts`

- **`faceDetectKey(ipAddress, urlPathName)`**: `JSON.stringify([ipAddress, urlPathName])` で保存キーを作る。
- **`getPersistedFacedetection(...)`**: 保存値を返す。未保存なら URL / clientMode の既定値を返す。
- **`persistFacedetection(client)`**: 現在の `facedetection` を `clientState.faceDetectCommand` に保存する。

### `state/states/clientState.ts`

- `clientState` 自体は in-memory のまま。
- `clientState.faceDetectCommand` だけを `createPersistedState("faceDetectCommand", {})` で生成し、Redis の `state:faceDetectCommand` に保存する。
- `disconnectFromClient` は `clientState.client[id]` を削除するが、`faceDetectCommand` は残すため再接続後も復元できる。

### `clientSetting/clientSettingsEmit.ts`

- **`buildPayload(id)`**: `{ facedetection: c.facedetection, hanged: c.hanged }` を返す（クライアント未登録なら `null`）。
- **`emitClientSettings(id)`**: 単一クライアントへ `clientSettingsFromServer` を送信。接続時と `FACEDETECT` コマンドで使用。
- **`broadcastClientSettings()`**: 全クライアントへ送信するが、**現在呼び出し元はない**。設定送信は接続時と `FACEDETECT` コマンド時に行われる。

### `socket/wsServer.ts`

- `connectFromClient` 成功時に `emitClientSettings(id)` を呼ぶ。
- `faceDetectFromClient` 受信時:
  1. `countersRedis.increment("faceDetect")` でカウンタ加算（ログ出力のみ。完了は待たない）
  2. `await faceDetectScenario(id)` を実行

### `scenario/faceDetectScenario.ts`

`faceDetectScenario(detectedClientId)` の処理フロー:

1. `execStop(pickClientId() ?? "all")` で再生中ストリーム・コマンドを全停止。
2. CHAT を開始。`detectedClientId` があればその端末に `chatReqEmit(id)`、なければ全体へ。`streamState.target.CHAT` は 5秒後に全クライアントへ戻す。
3. `recordEmit(detectedClientId, false)` で検出端末に録画リクエスト（PLAYBACK / `recordIndex` 採番 / timeout 10秒）。`currentState.RECORD` ガードはコメントアウトされており、毎回実行される。
4. M5 の `rotation` を `m5Test` → `blinkM5Switch("rotation", state, 50, 16)` で点滅させ、60秒後に状態を再取得し、ON なら `m5Switch("rotation", false)` で停止。
5. `faceDetectScenario.json` のステップを実行:
   - `delayMs: 0` — `playFirstBuffer`: その時点で Redis に保存済みの最新 (recent) PLAYBACK バッファを**検出端末で**再生。同時に開始した録画の完了は待たない。
   - `delayMs: 15000` — `playRestBuffers`: today / yesterday の候補（yesterday は現在常に false なので実質 today のみ）をランダムな端末で再生。候補の判定は非同期で、15秒後までに完了した場合のみ再生される。
6. 40秒後に `stopStream()` で全ストリームを停止。

バッファ候補の決定（`PLAYBACK` の `recordIndex` エントリを参照）:

- **recent**: 最大 `recordIndex` のエントリ。`playFirstBuffer` の対象。
- **today**: 本日0時以降かつ recent 以外のエントリのうち、1時間前に最も近いもの。
- **yesterday**: `itsukiState.faceDetect.yesterdayLoaded` が `true` のときのみ。`scenarioItsuki` の更新処理がコメントアウトされているため**現状は常に `false`**。また `YESTERDAY` は通常の `streamList` に含まれず、`loadYesterdayPlayback` が `streamList` へ追加する実装（呼び出しは現在コメントアウト）。フラグだけを true にしても、`streamList` に `YESTERDAY` が無ければ再生されない。

その他の状態:

- `availableBuffersState` は候補の有無を書き込むが、**読み取り元がなく未使用**。
- シナリオ実行時間（最大 `delayMs` = 15秒）+ `FACE_DETECT_BLOCK_AFTER_MS` (20秒) = 35秒を
  `faceDetectBlockFromServer` で通知する行は**コメントアウト中**（復活させるとフロント側の `blockFaceDetection` が機能する。`ioState` の import 追加も必要）。
- ただし 35秒は `faceDetectScenario.json` のステップだけを基準にしており、40秒の `stopStream()` と60秒の M5 停止は含まない。復活させてもシナリオ後半は顔検出が再開され得る。

### `scenario/faceDetectScenario.json`

```json
{
  "steps": [
    { "delayMs": 0,     "actions": [{ "type": "playFirstBuffer" }] },
    { "delayMs": 15000, "actions": [{ "type": "playRestBuffers" }] }
  ]
}
```

---

## メッセージプロトコル

### サーバー → クライアント: `clientSettingsFromServer`

```json
{
  "type": "clientSettingsFromServer",
  "data": { "facedetection": true, "hanged": false }
}
```

送信タイミング: クライアント接続成立直後（`connectFromClient` 成功時）と、`FACEDETECT` コマンド実行時。

フロントの `socket.ts` ハンドラ:

```ts
socketState.socket.on("clientSettingsFromServer", (data) => {
  if (data?.facedetection) {
    initFaceDetection().catch(...);
  } else {
    stopFaceDetection();
  }
});
```

### クライアント → サーバー: コマンド `FACEDETECT`

通常のキーボードコマンドと同じく `charFromClient` で1文字ずつ送信され、Enter で `receiveEnter` → `execEnter` が実行される。専用の WebSocket メッセージは追加していない。

### クライアント → サーバー: `faceDetectFromClient`

```json
{
  "type": "faceDetectFromClient",
  "data": { "x": 120, "width": 80, "height": 80 }
}
```

- 正面が 200ms 継続して認識成立した瞬間に送信（`detection.box` の `{x, width, height}`。`y` は未送信）。顔をそらして再度正面になると再送される。
- サーバーはカウンタ加算を開始した後、`faceDetectScenario(id)` を実行する（加算の完了は待たない）。

### サーバー → クライアント: `faceDetectBlockFromServer`（現状未使用）

```json
{
  "type": "faceDetectBlockFromServer",
  "data": { "durationMs": 35000 }
}
```

- フロントに `blockFaceDetection(durationMs)` を呼ぶハンドラは存在するが、サーバー側の emit がコメントアウトされているため現状は送信されない。

---

## 挙動タイムライン（認識成立時）

以下は推論・描画時間を無視した最短ケースの目安。

```
T=0.00s   正面に入る（frontalSince 記録。emit はまだしない）
T≈0.30s   次の検出でも正面 → 認識成立
          - faceDetectFromClient 送信
          - カメラ1フレームを1秒間表示
T≈0.30s   サーバー: faceDetect カウンタ加算 → faceDetectScenario
          - 全停止 → CHAT 開始 → 録画リクエスト
          - recent バッファを検出端末で再生
          - M5 rotation 点滅開始
T≈15.30s  playRestBuffers（today のみ。yesterday は現在無効）
T≈40.30s  stopStream（全ストリーム停止）
T≈60.30s  M5 rotation 停止
```

---

## 既知の挙動・留意点

- **確定タイミング**: 検出周期は「推論・描画時間 + 300ms」で、確認は「正面判定開始から 200ms 以上経過した最初の検出サイクル」で行われる。正面を向いてから成立までは、推論・描画時間を含めて **0.6秒以上**かかることがある（検出周期が推論・描画時間に依存するため）。
- **表情データは未使用**: `withFaceExpressions()` を呼ぶが結果は使っていない。ランドマークは描画に加えて正面判定（顎・鼻先）に使用する。
- **`detection.box.y` は未送信**: 縦位置が必要になったら追加する。
- **ブロック通知は無効**: サーバー側 emit がコメントアウトのため `blockFaceDetection` は現状到達しないコード。
- **点滅オーバーレイは削除済み**: 以前の `#faceFlash`（全画面白黒点滅）と `FLASH_DISABLE_MS` は実装から削除した。M5 rotation の点滅や旧 `personDetectFromServer` の `flickering()` は別機能として残っている。
- **`yesterdayLoaded` は常に false**: `scenarioItsuki` の更新処理がコメントアウトされており、yesterday 再生は現状到達しない。
- **`availableBuffersState` は未使用**: 書き込みのみで読み取り元がない。`faceDetectScenario.ts` の `SNAPSHOT_DISPLAY_MS`、`itsukiState` の `oneHourLoaded` / `prviousLoaded` も未使用。
- **`/1`・`/2` は URL だけでは無効**: `FACEDETECT` コマンドで有効化できる。URL で常時有効にするには `connectFromClient.ts` のコメントアウトされた `facedetection` 行を復活させ、直後の `const facedetection = false;` を削除する。
- **保存キーの制約**: `faceDetectCommand` は IP アドレス + URL パスで識別する。IP が変わると保存値は引き継がれず、同じ IP・同じパスの複数端末は同じ状態を共有する。
- **複数顔は先頭のみ**: `resized[0]` だけを使う。
- **録画ガードなし**: `recordEmit` の `currentState.RECORD` ガードはコメントアウトされており、認識のたびに録画リクエストが飛ぶ。
- **連続発火・多重実行ガードなし**: 正面のままなら再送されないが、顔をそらして戻ると再送される。サーバー側にシナリオの実行中フラグやクールダウンはなく、複数クライアントの認識や再発火が重なると `faceDetectScenario` が並行実行され得る。2回目の `execStop()` が1回目の再生を止めることがある。
- **送信元の検証なし**: サーバーは `faceDetectFromClient` の送信元が `facedetection: true` かを確認せず、座標の範囲も検証しない。`x` / `width` / `height` は検証とログ以外に使われない。
- **検出ループの例外**: `detectAllFaces` が reject すると `detectLoop` に try/catch がなく、次回の `setTimeout` に到達しないため検出が停止する。`initFaceDetection()` は `detectLoop()` を await していないため、呼び出し元の `.catch` でも拾えない。`active` は true のままなので、同じ `facedetection: true` の再送では `initFaceDetection()` が早期 return し、復旧しない。
- **テスト範囲**: `isFaceDetectData` のバリデーション、`clientSettings`、フロントの `clientSettingsFromServer` ハンドラ、`FACEDETECT` の `receiveEnter` / `execEnter` / 再接続時の復元にはテストがある。`faceApi` / `faceDetectScenario` の自動テストはない。

---

## 旧仕様からの変更点（このドキュメントの更新内容）

- 旧・来訪フラグ方式（`personDetectState` の 15分タイマー、`POST /api/persondetect`、`personDetectState.flag` との AND）は廃止。`app.ts` のハンドラはコメントアウトで残置。
- 起動条件に `FACEDETECT` コマンドを追加。入力端末の `facedetection` をトグルする。
- `FACEDETECT` の状態は `clientState.faceDetectCommand` に保存し、Redis の `state:faceDetectCommand` で再接続・再起動後も復元する。
- 送信間引きは 30秒クールダウン方式から「正面 200ms 継続の確認 + 連続正面中の再送抑止」に変更。全画面の点滅オーバーレイ（`#faceFlash`）は削除した（`faceDetectBlockFromServer` は未使用）。
- 検出ループの待ち時間は 100ms → 250ms → 300ms に間引き。
- 認識時のサーバー処理は「ランダムな過去タイムスタンプの PLAYBACK 再生」から「`faceDetectScenario` による録画 + recent/today 再生（yesterday は現在無効）」に変更。

---

## 関連ファイル一覧

### バックエンド

- `packages/backend/src/cmd/receiveEnter.ts` — `FACEDETECT` のコマンド判定
- `packages/backend/src/cmd/execEnter.ts` — `facedetection` のトグルと設定送信
- `packages/backend/src/clientSetting/faceDetectPersistence.ts` — `FACEDETECT` 状態の保存キー・復元・保存
- `packages/backend/src/state/states/clientState.ts` — `faceDetectCommand` の永続化
- `packages/backend/src/clientSetting/connectFromClient.ts` — 接続時の `client.facedetection` 決定
- `packages/backend/src/clientSetting/clientSettingsEmit.ts` — `clientSettingsFromServer` の送信（接続時 / `FACEDETECT`）
- `packages/backend/src/socket/wsServer.ts` — 接続時送信、`faceDetectFromClient` 受信処理
- `packages/backend/src/scenario/faceDetectScenario.ts` — 認識後のシナリオ実行
- `packages/backend/src/scenario/faceDetectScenario.json` — シナリオ定義（ステップ）
- `packages/backend/src/state/states/itsukiState.ts` — `faceDetect.yesterdayLoaded` 保持
- `packages/backend/static/models/` — face-api.js モデルファイル

### フロントエンド

- `packages/frontend/src/faceApi/index.ts` — 顔検出・正面判定・スナップショットの実装本体
- `packages/frontend/src/socket.ts` — `clientSettingsFromServer` / `faceDetectBlockFromServer` ハンドラ
- `packages/frontend/public/models/` — face-api.js モデルファイル
