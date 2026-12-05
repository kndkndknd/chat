# 顔認識（face-api.js）実装ドキュメント

`face-api.js` を用いたフロント側のリアルタイム顔検出・正面判定と、それを通知として受け取るバックエンドの共通処理（`faceDetectScenario`）の実装説明。

- 顔検出はクライアント（ブラウザ）側で実行する。**個人識別は行わず**、顔の有無・向き（正面度）・表情ラベルを扱う。
- 正面判定が `FRONTAL_CONFIRM_MS = 200ms` 継続した時点でサーバーへ通知し、サーバーは10秒録画の要求を行う。`expression` が `neutral` / `sad` / `angry` / `fearful` / `disgusted` のときは CHAT と PLAYBACK を開始し、負の4表情では GLITCH.CHAT も有効化する（このシナリオが有効化した場合だけガード終了時に解除）。`happy` / `surprised` では検出端末とランダムなもう1台の間で WebRTC 通話を開始し、5秒後に CHAT を開始する。`neutral` と `surprised` では CHAT の randomrate も20秒間だけ有効化する（事前に有効な場合は維持）。表情は確信度が低い場合 `neutral` に丸める。認識時はストリームを停止せず、実行後20秒間の多重実行ガード終了時に全停止・顔認識から開始した WebRTC 通話の終了・GLITCH.CHAT / randomrate 解除を行う。
- サーバーは `faceDetectFromClient` を登録済みかつ `facedetection: true` の端末だけから受け付け、`expression` を7クラスに限定する。接続単位のレート制限と、カウンタ更新失敗時の catch も行う。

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
                                                        ▼ 確信度を考慮した表情を付けて emit
faceDetectFromClient <──────────────────────────────────┘
  { x, width, height, expression }
  │
  ├─ 送信元チェック（登録済み + facedetection: true）
  ├─ 接続単位レート制限（1秒）
  ├─ countersRedis.increment("faceDetect")（非同期、失敗は catch）
  │
  ▼ 全表情で実行
faceDetectScenario(expression, id)
  ├─ recordEmit(id, false)          … 検出端末に10秒間の録画リクエスト（停止はしない）
  ├─ expression 分岐
  │    ├─ neutral / sad / angry / fearful / disgusted は CHAT + PLAYBACK 開始
  │    │    （CHAT: 検出端末へ chatReqEmit / 5秒後に target を全端末へ）
  │    │    （neutral は CHAT randomrate も20秒間有効化）
  │    ├─ sad / angry / fearful / disgusted は GLITCH.CHAT も有効化
  │    │    （PLAYBACK / TIMELAPSE は変更せず、このシナリオが有効化した場合だけ解除）
  │    └─ happy / surprised は WebRTC 通話を開始し、5秒後に CHAT を開始
  │         （surprised は CHAT randomrate も20秒間有効化）
  └─ 20秒間の多重実行ガード → 20秒後に execStop("all")・WebRTC 通話終了・GLITCH.CHAT / randomrate 解除
```

---

## モデルファイル

`packages/frontend/public/models/` に配置し、ビルド時に `packages/backend/static/models/` へコピーされる（static 側も git 管理されている）。

- `tiny_face_detector_model-*` — 顔検出
- `face_landmark_68_tiny_model-*` — 68点ランドマーク
- `face_expression_model-*` — 表情認識（最大確率のラベルで分岐。`neutral` / `sad` / `angry` / `fearful` / `disgusted` は CHAT と PLAYBACK を開始し、負の4表情は GLITCH.CHAT も有効化。`happy` / `surprised` は WebRTC 通話を即時開始し、5秒後に CHAT を開始）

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
| `NON_NEUTRAL_MIN_PROBABILITY` | `0.55` | 非 neutral を採用する最低確率（`faceSelection.ts`） |
| `NON_NEUTRAL_MIN_MARGIN` | `0.1` | 1位と2位に必要な確率差（`faceSelection.ts`） |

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

1周期分の処理は `detectOnce()` に分離し、`detectLoop()` は `try/catch/finally` で囲む。推論や描画が reject/throw しても次周期のタイマーを `finally` で張り直すため、1回の失敗では検出ループは停止しない。失敗時は `frontalSince` を破棄し、失敗をまたいで正面を確定しないようにする。

1. **ブロック中**: `Date.now() < faceDetectBlockedUntil` の間は推論（`detectAllFaces`）も emit も行わず、キャンバスをクリアして次のループへ。
2. `video.readyState >= 2 && video.videoWidth > 0` のとき検出を実行:

   ```ts
   faceapi
     .detectAllFaces(video, new faceapi.TinyFaceDetectorOptions())
     .withFaceLandmarks(true)
     .withFaceExpressions();
   ```

3. 結果を `window.innerWidth / innerHeight` にリサイズし、キャンバスをクリア。
4. 顔が 1 つ以上あれば `drawFaceLandmarks` で描画し、**面積が最大の顔**を `pickPrimaryFace()` で主顔として選ぶ。面積が同じ場合は検出スコアが高い方を選ぶ。

検出対象は `#video`（`index.html` では `display:none`）。`initVideo()` が `play()` し、`initVideoStream()` が `srcObject` を設定する。認識成立時に `showCapturedFrame()` を呼ぶ実装だが、現在は呼び出しがコメントアウトされている。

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
  - すでに `frontalSince` があり、`Date.now() - frontalSince >= FRONTAL_CONFIRM_MS` なら**認識成立**。主顔の表情を `selectExpression()` で選び、`expression` として付けて送信する:
    1. `faceDetectFromClient` を `{x, width, height, expression}` で送信（`detection.box` の値。`y` は送らない）
    2. `showCapturedFrame()` でカメラ映像を1フレームだけ全画面に1秒間表示（現在の作業ツリーでは呼び出しをコメントアウト）
    3. `wasFrontal = true`
  - `selectExpression()` は最大確率が `neutral` ならそのまま `neutral`。非 neutral は確率55%以上かつ2位と10ポイント差がある場合だけ採用し、それ以外は `neutral` に丸める。未知のラベルも `neutral` にする。
  - 現在、フロント側の表情 `switch` はコメントアウトされており、`neutral` 以外の表情でも同じペイロードを送信する。`neutral` 以外をどう扱うかはバックエンドの `faceDetectScenario` 内の `switch` で判定する。
- **neutral 以外の表情**: 送信自体は行われ、バックエンドの `faceDetectScenario` も実行される。`neutral` と `sad` / `angry` / `fearful` / `disgusted` は CHAT と PLAYBACK を開始し（負の4表情は GLITCH.CHAT も有効化）、`happy` / `surprised` は WebRTC 通話を即時開始して5秒後に CHAT を開始する。`wasFrontal` は true になるため、正面を向いたまま再送されない（顔をそらして戻ると再送）。
- **正面から外れている**: `wasFrontal = false`、`frontalSince = null`。
- **顔がない**: `wasFrontal = false`、`frontalSince = null`。
- **映像が未準備**: 何もせず次のループへ。

正面が `FRONTAL_CONFIRM_MS` 未満で途切れた場合（横を向いた・顔が消えた）は `frontalSince` が破棄され、認識成立しない。

#### スナップショット (`#faceSnapshot`)

- 認識成立の瞬間に `video` の1フレームを `drawImage` で canvas に取り込み、全画面表示する。
- ただし現在の作業ツリーでは `showCapturedFrame()` の呼び出しがコメントアウトされており、実際には表示されない。
- アスペクト比を保って contain 配置、背景は黒。`SNAPSHOT_DURATION_MS = 1000ms` 後に非表示。
- `hideCapturedFrame()` はタイマーと表示をクリアする。

#### `blockFaceDetection(durationMs)`

- `faceDetectBlockedUntil = Date.now() + durationMs` を設定し、その間は検出・emit を停止する。
- 呼び出し元は `socket.ts` の `faceDetectBlockFromServer` ハンドラだが、**サーバー側の送信実装は削除済み**のため実際には発火しない（後述）。

#### `resetFaceDetectionTracking()`

- `wasFrontal` と `frontalSince` だけを破棄する。検出ループは止めない。
- `socket.ts` の `connected` ハンドラで呼ぶ。切断中に `wasFrontal = true` になっていると、再接続後も再送されないため、接続のたびに正面確認をやり直させる。
- 再接続後は次の正面確認（約2周期、推論時間を含め約0.6秒以上）で新しい接続 ID へ送信される。

#### `stopFaceDetection()`

- `active = false` にしてループを終了させ、`resetFaceDetectionTracking()` で `wasFrontal` / `frontalSince` を破棄する。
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
- 保存キーは端末ID + URL パス。端末IDはフロントが localStorage に保存したランダムIDで、`connectFromClient` の `deviceId` として送る。端末ID未対応のクライアントは従来どおり IP アドレス + URL パスを使う。端末IDがある場合も、旧 IP + パスキーの保存値があれば初回だけ移行する。

---

## バックエンド実装

### `cmd/receiveEnter.ts` / `cmd/execEnter.ts`（`FACEDETECT`）

- `receiveEnter` のコマンド判定に `FACEDETECT` を追加。
- `execEnter` で `clientState.client[id].facedetection` を反転し、`emitClientSettings(id)` で `clientSettingsFromServer` を送信する。
- 未登録クライアントには `FACEDETECT: client is not registered` を返す。
- 結果は `FACEDETECT true/false` として入力端末へ `stringEmit` する。

### `clientSetting/faceDetectPersistence.ts`

- **`faceDetectKey(ipAddress, urlPathName, deviceId?)`**: `deviceId` があれば `JSON.stringify(["device", deviceId, urlPathName])`、なければ従来の `JSON.stringify([ipAddress, urlPathName])` で保存キーを作る。
- **`getPersistedFacedetection(ipAddress, urlPathName, defaultValue, deviceId?)`**: 保存値を返す。端末IDがある場合は端末IDキーを優先し、未保存なら旧 IP + パスキーを初回のみ参照する。保存値が boolean でない場合は既定値を使う。
- **`persistFacedetection(client)`**: 現在の `facedetection` を、`deviceId` があれば端末IDキーへ、なければ従来キーへ保存する。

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
  1. `isFaceDetectData` で座標と `expression`（7クラス）を検証する。未知の `expression` は破棄する。
  2. 送信元が `clientState.client[id]` に登録済みで、`facedetection === true` であることを確認する。
  3. 接続単位のレート制限（`FACE_DETECT_MIN_INTERVAL_MS = 1000`）を超えた連投を破棄する。
  4. `countersRedis.increment("faceDetect")` でカウンタ加算（ログ出力のみ。完了は待たない）。失敗は catch してログに留める。
  5. `await faceDetectScenario(data.expression, id)` を実行し、表情ごとの分岐は `faceDetectScenario` 内の `switch` で行う。

### `scenario/faceDetectScenario.ts`

`faceDetectScenario(expression, detectedClientId?)` の処理フロー:

1. `guardActive` が true なら早期 return（実行開始から20秒間）。
2. `recordEmit(detectedClientId, false)` で検出端末に録画リクエスト（PLAYBACK / `recordIndex` 採番 / timeout 10秒）。`currentState.RECORD` ガードはコメントアウトされており、毎回実行される。認識時はストリームを停止しない（停止は20秒ガード終了時）。
3. `expression` で分岐する。`neutral` / `sad` / `angry` / `fearful` / `disgusted` のときは CHAT と PLAYBACK を開始する。CHAT は `detectedClientId` があればその端末に `chatReqEmit(id)`、なければ全体へ要求し、`streamState.target.CHAT` は 5秒後に全クライアントへ戻す。PLAYBACK は `execStreamPreparation("PLAYBACK", detectedClientId ?? "all")` で開始する（通常の PLAYBACK コマンドと同じく stream 対応端末全体）。`sad` / `angry` / `fearful` / `disgusted` では CHAT 開始前に、まだ無効なら `glitchState.glitch.CHAT = true` にする（PLAYBACK / TIMELAPSE は変更しない）。`neutral` と `surprised` では、CHAT の randomrate が無効なら `sampleRateState.randomrate.CHAT = true` にし、所有権マーカー `faceDetectRandomRateState.CHAT` を立てる（事前に有効な場合は変更しない）。`happy` / `surprised` のときは `startWebRtcCall(detectedClientId)` で WebRTC 通話を即時開始し（相手は SnowLeopard / noStream を除く接続端末からランダム）、`setTimeout(5000)` 後に `startChat(detectedClientId)` を呼ぶ。`expression` がない場合は `switch` 内では何もしない（録画とガードは `expression` によらず共通で実行される）。
4. 実行開始から20秒時点で `execStop("all")` を実行して全停止し、顔認識から開始した WebRTC 通話を終了し（`endWebRtcCallIfOrigin("faceDetect", "guard")`）、このシナリオが有効化した場合だけ `glitchState.glitch.CHAT = false` と `sampleRateState.randomrate.CHAT = false` に戻してガードを解除する。事前に有効化されていた GLITCH.CHAT / randomrate は維持する。`WEBRTC` コマンド由来の通話は終了しない。

以前の実装にあった M5 rotation の点滅、recent/today/yesterday バッファの再生、40秒後の `stopStream()`、顔認識ブロックの通知は削除済み。`faceDetectScenario.json` も削除したため、シナリオステップの実行は行わない。

CHAT はガード終了時の `execStop("all")` で停止する。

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

### クライアント → サーバー: `connectFromClient`（`deviceId`）

```json
{
  "type": "connectFromClient",
  "data": {
    "clientMode": "client",
    "urlPathName": "/face",
    "deviceId": "6f1c2a3e-..."
  }
}
```

- フロントは `localStorage` の `chat.deviceId` に保存したランダム ID を `deviceId` として送る。localStorage が使えない場合は送らず、サーバーは IP + URL パスへフォールバックする。
- サーバーは `deviceId` を `clientState.client[id].deviceId` に保持し、`FACEDETECT` の保存キーに使う。端末IDの長さは1〜128文字。

### クライアント → サーバー: コマンド `FACEDETECT`

通常のキーボードコマンドと同じく `charFromClient` で1文字ずつ送信され、Enter で `receiveEnter` → `execEnter` が実行される。専用の WebSocket メッセージは追加していない。

### クライアント → サーバー: `faceDetectFromClient`

```json
{
  "type": "faceDetectFromClient",
  "data": { "x": 120, "width": 80, "height": 80, "expression": "neutral" }
}
```

- 正面が 200ms 継続して認識成立した瞬間に送信（`detection.box` の `{x, width, height, expression}`。`y` は未送信）。`expression` は面積最大の主顔から `selectExpression()` で選ぶ。非 neutral は確率55%以上かつ2位と10ポイント差がある場合だけ採用し、それ以外は `neutral` にする。表情 `switch` はコメントアウト中だが、選んだラベルはすべて送信する。顔をそらして再度正面になると再送される。
- サーバーは送信元が登録済みで `facedetection: true` のときだけ受け付け、接続単位で1秒のレート制限を行う。`expression` は7クラス以外を破棄する。通ればカウンタ加算を開始した後、`faceDetectScenario(data.expression, id)` を実行する（加算の完了は待たない）。`neutral` / `sad` / `angry` / `fearful` / `disgusted` のとき CHAT と PLAYBACK を開始し、負の4表情は CHAT 開始前に（まだ無効なら）GLITCH.CHAT を有効化し、このシナリオが有効化した場合だけガード終了時に解除する。`happy` / `surprised` のときは WebRTC 通話を即時開始し、5秒後に CHAT を開始する。`expression` が無い場合は録画と20秒ガードのみ行う（停止はガード終了時）。

### サーバー → クライアント: `faceDetectBlockFromServer`（現状未使用）

フロントの `blockFaceDetection(durationMs)` を呼ぶハンドラは残っているが、サーバー側の時間計算・送信実装は削除済みのため、このメッセージは送信されない。

---

## 挙動タイムライン（認識成立時）

以下は推論・描画時間を無視した最短ケースの目安。

```
T=0.00s   正面に入る（frontalSince 記録。emit はまだしない）
T≈0.30s   次の検出でも正面 → 認識成立（主顔の確信度を考慮した表情を付けて emit）
          - フロントは選択した表情で faceDetectFromClient を送信（表情 switch はコメントアウト中）
          - バックエンドは送信元・expression・レート制限を検証して faceDetectScenario を実行
T≈0.30s   サーバー: faceDetect カウンタ加算 → faceDetectScenario
          - 10秒録画リクエスト（認識時は停止しない）
          - sad / angry / fearful / disgusted は GLITCH.CHAT 有効化
          - neutral と上記4表情は CHAT + PLAYBACK を即時開始
          - neutral / surprised は CHAT randomrate を20秒間有効化
          - happy / surprised は WebRTC 通話を即時開始し、5秒後に CHAT 開始
          - 20秒間の多重実行ガード開始
T≈5.30s   neutral / 負の4表情: CHAT の送出先を全クライアントへ拡大
T≈5.30s   happy / surprised: CHAT を開始（さらに5秒後に送出先を全端末へ拡大）
T≈10.30s  happy / surprised: CHAT の送出先を全クライアントへ拡大
T≈20.30s  execStop("all")・WebRTC 通話終了、このシナリオが有効化した GLITCH.CHAT / CHAT randomrate を解除してガード解除
```

---

## 既知の挙動・留意点

- **確定タイミング**: 検出周期は「推論・描画時間 + 300ms」で、確認は「正面判定開始から 200ms 以上経過した最初の検出サイクル」で行われる。正面を向いてから成立までは、推論・描画時間を含めて **0.6秒以上**かかることがある（検出周期が推論・描画時間に依存するため）。
- **表情は確信度を考慮して送信**: `withFaceExpressions()` の結果を `selectExpression()` に渡し、`neutral` が最大ならそのまま、非 neutral は確率55%以上かつ2位と10ポイント差がある場合だけ採用する。満たさない場合は `neutral` に丸める。フロント側の表情 `switch` はコメントアウト中だが、選んだラベルは送信する。バックエンドは `neutral` / `sad` / `angry` / `fearful` / `disgusted` で CHAT と PLAYBACK、`happy` / `surprised` で WebRTC 通話を即時開始し5秒後に CHAT を開始する。負の4表情は、まだ無効な場合だけ GLITCH.CHAT を有効化し、このシナリオが有効化した場合だけガード終了時に解除する。`wasFrontal = true` になるため正面継続中は再送されず、顔をそらして戻ると再送される。スナップショット呼び出しは現在コメントアウト。ランドマークは描画に加えて正面判定（顎・鼻先）に使用する。
- **`detection.box.y` は未送信**: 縦位置が必要になったら追加する。
- **顔認識ブロック通知は未使用**: サーバー側の時間計算・送信は削除済み。フロントの `blockFaceDetection` / `faceDetectBlockFromServer` ハンドラは残っているが到達しない。
- **点滅オーバーレイは削除済み**: 以前の `#faceFlash`（全画面白黒点滅）と `FLASH_DISABLE_MS` は実装から削除した。M5 の点滅・回転シーケンスも削除済み（リレー制御 `m5Switch` / `m5Test` はコマンド用途で `m5Access` に残っている）。
- **yesterday 再生は削除済み**: `faceDetectScenario` から today / yesterday の判定・再生処理を削除した。`itsukiState.faceDetect.yesterdayLoaded` は本シナリオでは使わない。
- **`availableBuffersState` は削除済み**: 候補バッファの状態管理は `faceDetectScenario` から削除した。
- **`/1`・`/2` は URL だけでは無効**: `FACEDETECT` コマンドで有効化できる。URL で常時有効にするには `connectFromClient.ts` のコメントアウトされた `facedetection` 行を復活させ、直後の `const facedetection = false;` を削除する。
- **保存キーは端末ID + URL パス**: フロントが localStorage に保存した `deviceId` を `connectFromClient` で送り、その端末だけの FACEDETECT 状態として保存する。同一 IP・同一パスの複数端末や nginx 経由でも分離される。端末ID未対応のクライアントは従来どおり IP + URL パス。端末IDがある場合も、旧 IP + パスキーが残っていれば初回だけ移行する。
- **複数顔は面積最大の主顔**: `pickPrimaryFace()` で面積最大の顔を選ぶ。面積が同じ場合は検出スコアが高い方。小型の背景の顔やポスターより、画面内で大きい顔を優先する。
- **再接続時は正面確認をリセット**: `socket.ts` の `connected` で `resetFaceDetectionTracking()` を呼ぶ。切断中に `wasFrontal = true` になった場合でも、再接続後に次の正面確認で新しい接続 ID へ再送される。
- **録画ガードなし**: `recordEmit` の `currentState.RECORD` ガードはコメントアウトされている。ただし `faceDetectScenario` の20秒ガードにより、本シナリオからの録画要求は20秒に1回に制限される。
- **20秒の多重実行ガード**: 実行開始から20秒間は `guardActive` が true のため、再認識・再送があっても `faceDetectScenario` は早期 return する（カウンタ加算とログは wsServer 側で行われる）。20秒時点で `execStop("all")` を実行して全停止し、ガードを解除する。20秒を過ぎると次の認識で再実行できる。ガードは非 neutral の認識でも開始される。
- **GLITCH は CHAT のみ・このシナリオが有効化した場合だけ解除**: `sad` / `angry` / `fearful` / `disgusted` では、`glitchState.glitch.CHAT` がまだ false のときだけ true にし、その場合に限り20秒ガード終了時に false へ戻す（PLAYBACK / TIMELAPSE は変更しない）。事前に有効化されていた場合や、neutral / happy / surprised の実行では変更しない。`glitchChange` を経由しないため `GLITCH: true` の stringEmit は発生しない。
- **CHAT randomrate の一時有効化**: `neutral` / `surprised` では、`sampleRateState.randomrate.CHAT` がまだ false のときだけ true にし、所有権マーカー `faceDetectRandomRateState.CHAT` を立てる。20秒ガード終了時に、このシナリオが有効化した場合だけ false に戻す。事前に有効化されていた場合は維持する。対象は CHAT のみで、PLAYBACK / TIMELAPSE / EMPTY は変更せず、`happy` と負の4表情でも変更しない。`chatReceive` は CHAT チャンク送信時にフラグを参照するため、既に再生中の CHAT にも次のチャンクから反映される。再起動時に true が残らないよう、`state:faceDetectRandomRate` のマーカーが true なら `resetRuntimeStreamState()` が CHAT を false に戻す。
- **neutral / 負の4表情の PLAYBACK**: `execStreamPreparation("PLAYBACK", detectedClientId ?? "all")` を録画完了前に呼ぶため、開始時点で存在する PLAYBACK バッファを stream 対応端末全体へ送出する。10秒録画の完了を待って新しいバッファを再生する処理は行わない。
- **happy / surprised の WebRTC 通話**: 検出端末が offerer、SnowLeopard / noStream を除く接続端末からランダムに選んだ1台が answerer。WebRTC 通話は認識時に即時開始し、CHAT は5秒後に開始する（CHAT の送出先拡大はさらに5秒後）。映像・音声は端末間の P2P で、サーバはシグナリングのみ。TURN / STUN は使わない。顔認識由来の通話は20秒ガード終了時に `webRtcCallEndFromServer` で終了する（`WEBRTC` コマンド由来の通話は維持）。相手候補がいない場合は通話しない。詳細は [webRtcCall.md](./webRtcCall.md)。
- **送信元検証・レート制限あり**: サーバーは `faceDetectFromClient` を、`clientState.client[id]` が登録済みかつ `facedetection === true` の端末だけから受け付ける。接続単位で1秒のレート制限を行い、`expression` は7クラスに限定する。座標 `x` / `width` / `height` は有限数かのみ検証し、範囲は検証しない（現状はログ以外に使わない）。`expression` は CHAT / PLAYBACK 開始、GLITCH 有効化、WebRTC 通話開始の判定に使われる。
- **検出ループの例外は再試行**: `detectLoop()` は1周期分の `detectOnce()` を `try/catch/finally` で囲み、推論・描画が失敗しても `finally` で次周期をスケジュールする。失敗時は `frontalSince` を破棄し、失敗をまたいで正面を確定しない。
- **テスト範囲**: `isFaceDetectData` のバリデーション（expression 7クラス、deviceId）、`clientSettings`、フロントの `clientSettingsFromServer` / `connected` ハンドラ、`FACEDETECT` の `receiveEnter` / `execEnter` / 再接続時の復元、`faceDetectPersistence` の端末IDキー・旧キー移行、`connectFromClient` の deviceId 分離、`faceDetectScenario` の neutral / 負の感情4表情（CHAT + PLAYBACK、GLITCH の所有権、neutral の randomrate、認識時は停止しない） / happy と surprised（WebRTC 通話の即時開始・5秒後の CHAT・surprised の randomrate・ガード終了時の終了/解除） / 非対象表情 の分岐と20秒ガード（`test/scenario/faceDetectScenario.test.ts`）、起動時の randomrate 残留解除（`test/state/startupState.test.ts`）、`callSession` の通話開始・中継・終了（`test/webRTC/callSession.test.ts`）、`faceApi` の推論失敗からの復旧（`test/faceApi/faceDetectLoop.test.ts`）、表情選択と主顔選択（`test/faceApi/faceSelection.test.ts`）、端末ID生成（`test/clientId/deviceId.test.ts`）にテストがある。

---

## 旧仕様からの変更点（このドキュメントの更新内容）

- 旧・来訪フラグ方式（`personDetectState` の 15分タイマー、`POST /api/persondetect`、`personDetectState.flag` との AND）は廃止。`app.ts` のハンドラはコメントアウトで残置。
- 起動条件に `FACEDETECT` コマンドを追加。入力端末の `facedetection` をトグルする。
- `FACEDETECT` の状態は `clientState.faceDetectCommand` に保存し、Redis の `state:faceDetectCommand` で再接続・再起動後も復元する。
- 送信間引きは 30秒クールダウン方式から「正面 200ms 継続の確認 + 連続正面中の再送抑止」に変更。全画面の点滅オーバーレイ（`#faceFlash`）は削除した（`faceDetectBlockFromServer` は未使用）。
- 検出ループの待ち時間は 100ms → 250ms → 300ms に間引き。
- 認識時のサーバー処理は「ランダムな過去タイムスタンプの PLAYBACK 再生」を経て、現在は「10秒録画要求（認識時は停止しない）・neutral / sad / angry / fearful / disgusted 時の CHAT + PLAYBACK 即時開始・happy / surprised 時の WebRTC 通話即時開始と5秒後の CHAT 開始」に変更。
- 表情分岐を `wsServer` から `faceDetectScenario` へ移動。全表情で共通処理（録画・20秒ガード）を実行し、`neutral` と `sad` / `angry` / `fearful` / `disgusted` のとき CHAT と PLAYBACK、`happy` / `surprised` のとき WebRTC 通話と5秒後の CHAT を開始する。
- `sad` / `angry` / `fearful` / `disgusted` の認識時に `glitchState.glitch.CHAT` を有効化し、neutral と同じ CHAT + PLAYBACK 開始処理を行うように変更。CHAT のグリッチは、このシナリオが有効化した場合だけ20秒ガード終了時に解除する。
- `happy` / `surprised` の認識時に検出端末とランダムなもう1台の間で WebRTC 通話（双方向の音声+映像、P2P、TURN/STUN なし）を即時開始し、5秒後に CHAT を開始し、20秒ガード終了時に通話を終了するように変更。`WEBRTC` コマンドからも同じ通話を開始できるが、コマンド由来の通話はガード終了では終了しない。詳細は [webRtcCall.md](./webRtcCall.md)。
- `neutral` / `sad` / `angry` / `fearful` / `disgusted` の認識時に CHAT と PLAYBACK を開始するように変更。PLAYBACK は通常の `PLAYBACK` コマンドと同じ経路で stream 対応端末全体へ送出する。
- `faceDetectScenario` に多重実行ガードを追加し、20秒時点で `execStop("all")` による全停止を行うように変更。

---

## 関連ファイル一覧

### バックエンド

- `packages/backend/src/cmd/receiveEnter.ts` — `FACEDETECT` のコマンド判定
- `packages/backend/src/cmd/execEnter.ts` — `facedetection` のトグルと設定送信
- `packages/backend/src/clientSetting/faceDetectPersistence.ts` — `FACEDETECT` 状態の保存キー・復元・保存（端末ID / 旧IPキー）
- `packages/backend/src/state/states/clientState.ts` — `faceDetectCommand` の永続化
- `packages/backend/src/state/states/faceDetectRandomRateState.ts` — CHAT randomrate の所有権マーカー
- `packages/backend/src/state/startupState.ts` — 再起動時の randomrate 残留解除
- `packages/backend/src/clientSetting/connectFromClient.ts` — 接続時の `client.facedetection` と `deviceId` の決定
- `packages/backend/src/socket/faceDetectGuard.ts` — `faceDetectFromClient` の送信元チェックとレート制限
- `packages/backend/src/faceExpression.ts` — `expression` の7クラス定義と検証
- `packages/backend/src/clientSetting/clientSettingsEmit.ts` — `clientSettingsFromServer` の送信（接続時 / `FACEDETECT`）
- `packages/backend/src/socket/wsServer.ts` — 接続時送信、`faceDetectFromClient` 受信処理、WebRTC シグナリング中継
- `packages/backend/src/scenario/faceDetectScenario.ts` — 認識後の処理（録画要求・neutral/負の表情の CHAT/PLAYBACK・neutral/surprised の CHAT randomrate・happy/surprised の WebRTC と5秒後の CHAT・20秒後の停止/通話終了/解除）
- `packages/backend/src/cmd/execStreamPreparation.ts` — neutral / 負の4表情時の PLAYBACK 開始
- `packages/backend/src/webRTC/callSession.ts` — 通話セッションと offer/answer/ICE の中継
- `packages/backend/static/models/` — face-api.js モデルファイル

### フロントエンド

- `packages/frontend/src/faceApi/index.ts` — 顔検出・正面判定・スナップショットの実装本体
- `packages/frontend/src/faceApi/faceSelection.ts` — 表情の確信度判定と主顔選択
- `packages/frontend/src/clientId.ts` — localStorage に保存する端末ID
- `packages/frontend/src/socket.ts` — `clientSettingsFromServer` / `faceDetectBlockFromServer` / `connected` ハンドラ、WebRTC 通話クライアント初期化
- `packages/frontend/src/webRTC/callClient.ts` — 通話の offer/answer/ICE 処理と全画面映像表示
- `packages/frontend/public/models/` — face-api.js モデルファイル
