# 顔認識（face-api.js）実装ドキュメント

`face-api.js` を用いたフロント側のリアルタイム顔検出・正面判定と、それを通知として受け取るバックエンドの共通処理（`faceDetectScenario`）の実装説明。

- 顔検出はクライアント（ブラウザ）側で実行する。**個人識別は行わず**、顔の有無・向き（正面度）・表情ラベルを扱う。
- 正面判定が `FRONTAL_CONFIRM_MS = 200ms` 継続した時点でサーバーへ通知し、サーバーは30チャンク録画の要求を行う。認識成立後は検出ループごとに成功（顔あり）／失敗（顔なし・非正面）を送信し、サーバーは**2回連続で失敗するまで継続**とみなす（2回に1回成功していれば継続）。2回連続失敗（または通知途絶）を検知してから**5秒後**に全停止・顔認識から開始した WebRTC 通話の終了・GLITCH.CHAT / randomrate 解除を行う。停止待ちの5秒間に再検出しても停止動作はキャンセルしない。
- `expression` が `neutral` / `surprised` または `sad` / `angry` / `fearful` / `disgusted` のときは CHAT と PLAYBACK を開始し、負の4表情では GLITCH.CHAT も有効化する（このシナリオが有効化した場合だけ停止時に解除）。`surprised` では CHAT / PLAYBACK の randomrate も停止まで有効化する（事前に有効な場合は維持）。`happy` では検出端末とランダムなもう1台の間で WebRTC 通話を開始し、同時に CHAT も開始する。`neutral` / `surprised` / `happy` では既存の GLITCH.CHAT を解除する。表情は確信度が低い場合 `neutral` に丸める。
- サーバーは `faceDetectFromClient` を登録済みかつ `facedetection: true` の端末だけから受け付け、`expression` を7クラスに限定する。接続単位のレート制限（250ms）と、カウンタ更新失敗時の catch も行う。カウンタはシナリオ開始時だけ加算する。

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
                                                        ▼ 認識成立後は検出ループごとに成功／失敗を emit
faceDetectFromClient <──────────────────────────────────┘
  成功: { detected: true, x, width, height, expression }
  失敗: { detected: false }
  │
  ├─ 送信元チェック（登録済み + facedetection: true）
  ├─ 接続単位レート制限（250ms）
  │
  ▼ 全表情で実行
receiveFaceDetectResult({ detected, expression, detectedClientId })
  ├─ 成功: シナリオが無ければ開始。実行中なら連続失敗回数をリセット（再セットアップしない）
  │    ├─ recordEmit(id, false)          … 検出端末に30チャンクの録画リクエスト（停止はしない）
  │    ├─ expression 分岐
  │    │    ├─ neutral / surprised / sad / angry / fearful / disgusted は CHAT + PLAYBACK 開始
  │    │    │    （CHAT: 検出端末へ chatReqEmit / CHAT 開始から3秒後に target を全端末へ）
  │    │    │    （surprised は CHAT / PLAYBACK randomrate も停止まで有効化）
  │    │    ├─ sad / angry / fearful / disgusted は GLITCH.CHAT も有効化
  │    │    │    （PLAYBACK / TIMELAPSE は変更せず、このシナリオが有効化した場合だけ解除）
  │    │    ├─ happy は WebRTC 通話と CHAT を同時に開始（PLAYBACK なし）
  │    │    └─ neutral / surprised / happy は既存の GLITCH.CHAT を解除
  │    └─ シナリオ開始時だけ countersRedis.increment("faceDetect")
  └─ 失敗: 連続失敗回数を加算。2回連続で「検出停止」と判定
       └─ 5秒後に execStop("all")・WebRTC 通話終了・GLITCH.CHAT / randomrate 解除
```

---

## モデルファイル

`packages/frontend/public/models/` に配置し、ビルド時に `packages/backend/static/models/` へコピーされる（static 側も git 管理されている）。

- `tiny_face_detector_model-*` — 顔検出
- `face_landmark_68_tiny_model-*` — 68点ランドマーク
- `face_expression_model-*` — 表情認識（最大確率のラベルで分岐。`neutral` / `surprised` と `sad` / `angry` / `fearful` / `disgusted` は CHAT と PLAYBACK を開始し、負の4表情は GLITCH.CHAT も有効化。`surprised` は CHAT / PLAYBACK の randomrate も有効化。`happy` は WebRTC 通話と CHAT を同時に開始）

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
| `FAILURE_REPORT_WINDOW_MS` | `10000` | 顔を見失ってから失敗通知を送り続ける時間 |
| `NON_NEUTRAL_MIN_PROBABILITY` | `0.55` | 非 neutral を採用する最低確率（`faceSelection.ts`） |
| `NON_NEUTRAL_MIN_MARGIN` | `0.1` | 1位と2位に必要な確率差（`faceSelection.ts`） |

#### モジュール状態

```ts
let overlayCanvas: HTMLCanvasElement | null = null;
let active = false;
let modelsLoaded = false;
let wasFrontal = false;        // 正面継続を確定済みか
let frontalSince: number | null = null; // 正面と判定され始めた時刻
let frontalMisses = 0;         // 正面から連続で外れた回数（1回では wasFrontal を落とさない）
let lastDetectedAt = 0;        // 最後に顔を検出した時刻（失敗通知の送信期限）

let snapshotOverlay: HTMLCanvasElement | null = null;
let snapshotTimer: ReturnType<typeof setTimeout> | null = null;

let faceDetectBlockedUntil = 0;
```

#### `initFaceDetection()`

1. `active === true` なら早期 return（二重起動ガード）。
2. 初回のみ 3 つのモデルを `Promise.all` で並列ロードする。ロード中の再呼び出しは同じ `modelsPromise` を共有し、`modelsLoaded = true` は成功時だけ設定する。
3. ロード中に `stopFaceDetection()` された場合は、世代番号 `sessionId` の不一致で開始せずに return する。
4. `<canvas id="faceCanvas">` を生成し `#wrapper` に追加（`position:absolute; z-index:3; pointer-events:none`）。
5. `active = true` にし、`detectLoop()` を開始。

`stopFaceDetection()` がモデルロード中に呼ばれた場合は、ロード完了後も検出ループを開始しない。ロード中の複数回の `initFaceDetection()` も 1 本のループにまとめられる。

#### `detectLoop()`

`setTimeout(() => detectLoop(), DETECT_INTERVAL_MS)` による疑似ループ。推論・描画処理が終わってから 300ms 待つため、実際の検出周期は「推論・描画時間 + 300ms」になる。

1周期分の処理は `detectOnce()` に分離し、`detectLoop()` は `try/catch/finally` で囲む。推論や描画が reject/throw しても次周期のタイマーを `finally` で張り直すため、1回の失敗では検出ループは停止しない。失敗時は `frontalSince` を破棄し、失敗をまたいで正面を確定しないようにする。次周期のタイマーは `active` が true かつ世代番号が一致する場合だけ張る。推論完了後にも同じ確認を行い、停止中に完了した古い周期は描画・emit を行わない。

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

- **正面（認識成立前）**:
  - `wasFrontal === false` のとき、`frontalSince` が未設定なら現在時刻を記録するだけ（確定はまだしない）。
  - すでに `frontalSince` があり、`Date.now() - frontalSince >= FRONTAL_CONFIRM_MS` なら**認識成立**し、`wasFrontal = true` にする。認識成立の周期から成功通知を送る。
- **正面（認識成立後）**: `wasFrontal === true` の間は、検出ループごとに主顔の表情を `selectExpression()` で選び、`{detected: true, x, width, height, expression}` を送信する（`detection.box` の値。`y` は送らない）。`selectExpression()` は最大確率が `neutral` ならそのまま `neutral`。非 neutral は確率55%以上かつ2位と10ポイント差がある場合だけ採用し、それ以外は `neutral` に丸める。未知のラベルも `neutral` にする。表情の分岐はバックエンドの `receiveFaceDetectResult` 内の `switch` で行う。
- **正面から外れている**: `frontalSince = null`、`frontalMisses++` にし、失敗通知 `{detected: false}` を送る。`frontalMisses` が1回だけなら `wasFrontal` は維持し、次に正面へ戻った周期で成功通知を送る。2回連続で外れたら `wasFrontal = false` にして、次に正面へ戻ったとき200msの確認をやり直す。
- **顔がない**: 正面から外れた場合と同じく `frontalSince = null`、`frontalMisses++` とし、失敗通知 `{detected: false}` を送る。1回の取りこぼしでは `wasFrontal` を落とさない。
- **映像が未準備**: 何もせず次のループへ。
- **失敗通知の送信期限**: 最後に顔を検出してから `FAILURE_REPORT_WINDOW_MS = 10秒` を超えると、失敗通知を送らない（無駄な送信を抑える）。サーバー側には通知途絶を検知する保険タイマーがある。

正面が `FRONTAL_CONFIRM_MS` 未満で途切れた場合（横を向いた・顔が消えた）は `frontalSince` が破棄され、認識成立しない。認識成立後に正面から外れた場合も、次に正面へ戻ったときは改めて200msの確認が必要になる。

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

- `active = false` にしてループを終了させ、`resetFaceDetectionTracking()` で `wasFrontal` / `frontalSince` を破棄し、`lastDetectedAt = 0` に戻す。
- スナップショットを停止し、`overlayCanvas` をクリア。
- モデルと DOM 要素は再起動高速化のため保持する。

---

## 起動条件

`clientState.client[id].facedetection` は、接続時の URL パス判定と `FACEDETECT` コマンドの両方で切り替わる
（旧実装の `personDetectState.flag` との AND は廃止済み）。

| 起動条件 | `facedetection` | 備考 |
| --- | --- | --- |
| URL `/1` `/2` `/3` | `true` | 既定で有効。保存された `FACEDETECT` の OFF だけが優先される |
| URL に `face` を含む（例: `/face`） | `true` | `clientMode === "client"` の既定値 |
| `noStream`（clientMode） | `true` | カメラが使える端末では検出ループが動く |
| その他の client | `true` | 保存された OFF がなければ有効 |
| `FACEDETECT` コマンド | 現在値を反転して保存 | コマンドを入力した端末のみ。OFF の端末では1回目で起動、2回目で停止 |
| ナイトモード中 | `false` 固定 | `FACEDETECT` でも ON にできない（保存値は変更しない） |

`FACEDETECT` の保存値がある場合、上記の URL / clientMode の既定値より優先される。

- `app.ts` の `app.get("/:name")` が index.html を返すため、`/face` でアクセスした端末も自動的に顔認識対象になる。
- 保存値がない場合の既定値は全クライアントで `true`。`FACEDETECT` で OFF にした端末だけが再接続後も OFF になる。
- ナイトモード中は `enableNightMode()` が全端末を `false` にし、新規接続端末も `applyNightModeToClient()` が `false` にする。`FACEDETECT` コマンドも拒否して `false` を維持し、保存値は変更しない。解除時はナイトモード前の設定へ戻る。
- 接続成立直後に `emitClientSettings(id)` が現在値を送信し、フロントの `clientSettingsFromServer` ハンドラが
  `initFaceDetection()` / `stopFaceDetection()` を切り替える。
- `FACEDETECT` は `receiveEnter` のコマンド判定に追加し、`execEnter` で `clientState.client[id].facedetection` を反転して `clientState.faceDetectCommand` に保存してから `emitClientSettings(id)` を呼ぶ。結果は `FACEDETECT true/false` として入力端末へ `stringEmit` する。ナイトモード中は反転せず `false` を維持し、`FACEDETECT false (night mode)` を返す。
- `clientState.faceDetectCommand` は `createPersistedState` で Redis の `state:faceDetectCommand` に保存される。再接続時は `connectFromClient` が保存値を URL 既定値より優先して復元する。
- 保存キーは端末ID + URL パス。端末IDはフロントが localStorage に保存したランダムIDで、`connectFromClient` の `deviceId` として送る。端末ID未対応のクライアントは従来どおり IP アドレス + URL パスを使う。端末IDがある場合も、旧 IP + パスキーの保存値があれば新しいキーが未保存の間は参照する（実際の書き込みは `FACEDETECT` 時）。

---

## バックエンド実装

### `cmd/receiveEnter.ts` / `cmd/execEnter.ts`（`FACEDETECT`）

- `receiveEnter` のコマンド判定に `FACEDETECT` を追加。
- `execEnter` で `clientState.client[id].facedetection` を反転し、`emitClientSettings(id)` で `clientSettingsFromServer` を送信する。
- ナイトモード中は反転せず `false` を維持し、保存も行わない。結果は `FACEDETECT false (night mode)` として返す。
- 未登録クライアントには `FACEDETECT: client is not registered` を返す。
- 結果は `FACEDETECT true/false` として入力端末へ `stringEmit` する。

### `clientSetting/faceDetectPersistence.ts`

- **`faceDetectKey(ipAddress, urlPathName, deviceId?)`**: `deviceId` があれば `JSON.stringify(["device", deviceId, urlPathName])`、なければ従来の `JSON.stringify([ipAddress, urlPathName])` で保存キーを作る。
- **`getPersistedFacedetection(ipAddress, urlPathName, defaultValue, deviceId?)`**: 保存値を返す。端末IDがある場合は端末IDキーを優先し、未保存なら旧 IP + パスキーを参照する。保存値が boolean でない場合は既定値を使う。
- **`persistFacedetection(client)`**: 現在の `facedetection` を、`deviceId` があれば端末IDキーへ、なければ従来キーへ保存する。

### `state/states/clientState.ts`

- `clientState` 自体は in-memory のまま。
- `clientState.faceDetectCommand` だけを `createPersistedState("faceDetectCommand", {})` で生成し、Redis の `state:faceDetectCommand` に保存する。
- `disconnectFromClient` は `clientState.client[id]` を削除するが、`faceDetectCommand` は残すため再接続後も復元できる。

### `clientSetting/clientSettingsEmit.ts`

- **`buildPayload(id)`**: `{ facedetection: c.facedetection, hanged: c.hanged }` を返す（クライアント未登録なら `null`）。
- **`emitClientSettings(id)`**: 単一クライアントへ `clientSettingsFromServer` を送信。接続時と `FACEDETECT` コマンドで使用。
- **`broadcastClientSettings()`**: 全クライアントへ送信する。ナイトモードの ON/OFF 時に使用する。

### `socket/wsServer.ts`

- `connectFromClient` 成功時に `emitClientSettings(id)` を呼ぶ。
- `faceDetectFromClient` 受信時:
  1. `isFaceDetectData` で `detected` と、成功時の座標・`expression`（7クラス）を検証する。未知の `expression` は破棄する。失敗通知 `{detected: false}` は座標・表情不要。
  2. 送信元が `clientState.client[id]` に登録済みで、`facedetection === true` であることを確認する。
  3. 接続単位のレート制限（`FACE_DETECT_MIN_INTERVAL_MS = 250`）を超えた連投を破棄する。検出ループは約300ms周期のため、成功・失敗の定期通知はそのまま通る。
  4. `await receiveFaceDetectResult({ detected, expression, detectedClientId: id })` を実行する。
  5. 戻り値が `"started"` のときだけ `countersRedis.increment("faceDetect")` でカウンタ加算し、ログを出す（定期通知では加算しない）。失敗は catch してログに留める。

### `scenario/faceDetectScenario.ts`

`receiveFaceDetectResult({ detected, expression?, detectedClientId? })` の処理フロー:

1. **失敗通知** (`detected === false`): 実行中かつ停止待ちでなければ連続失敗回数を加算する。このシナリオ中に一度も成功していない端末の失敗は無視する。2回連続失敗で「検出停止」と判定し、5秒後の停止タイマーを設置する。停止待ちに入った後の成功・失敗ではタイマーをキャンセルしない。
2. **成功通知** (`detected === true`):
   - シナリオが無ければ `startScenario()` を実行する。
   - 実行中なら連続失敗回数を0に戻す（セットアップは再実行しない）。参加端末として記録する。
   - 停止待ちに入った後は何もしない（停止動作は必ず実行する）。
3. `startScenario()` は `recordEmit(detectedClientId, false)` で検出端末に録画リクエスト（PLAYBACK / `recordIndex` 採番 / 30チャンク）を送る。`currentState.RECORD` ガードはコメントアウトされており、毎回実行される。認識時はストリームを停止しない（停止は検出停止の5秒後）。
4. `expression` で分岐する。`neutral` / `surprised` と `sad` / `angry` / `fearful` / `disgusted` のときは CHAT と PLAYBACK を開始する。CHAT は `detectedClientId` があればその端末に `chatReqEmit(id)`、なければ全体へ要求し、`streamState.target.CHAT` は CHAT 開始から3秒後に全クライアントへ戻す。PLAYBACK は `execStreamPreparation("PLAYBACK", detectedClientId ?? "all")` で開始する（通常の PLAYBACK コマンドと同じく stream 対応端末全体）。`sad` / `angry` / `fearful` / `disgusted` では CHAT 開始前に、まだ無効なら `glitchState.glitch.CHAT = true` にする（PLAYBACK / TIMELAPSE は変更しない）。`surprised` では、CHAT / PLAYBACK の randomrate が無効なら `sampleRateState.randomrate.CHAT` / `.PLAYBACK` を true にし、ストリームごとの所有権マーカー `faceDetectRandomRateState.CHAT` / `.PLAYBACK` を立てる（事前に有効なストリームは変更しない）。`neutral` / `surprised` / `happy` では、既に有効な `glitchState.glitch.CHAT` を false に戻す。`happy` のときは `startWebRtcCall(detectedClientId)` で WebRTC 通話を即時開始し（相手は SnowLeopard / noStream を除く接続端末からランダム）、`startChat(detectedClientId)` を同時に呼ぶ（PLAYBACK は開始しない）。`expression` がない場合は `switch` 内では何もしない（録画と停止判定は `expression` によらず共通で実行される）。
5. 停止判定（2回連続失敗、または成功通知が `SILENCE_TIMEOUT_MS = 10秒` 途絶）から `STOP_DELAY_MS = 5秒` 後に `execStop("all")` を実行して全停止し、顔認識から開始した WebRTC 通話を終了し（`endWebRtcCallIfOrigin("faceDetect", "guard")`）、このシナリオが有効化した場合だけ `glitchState.glitch.CHAT = false` と `sampleRateState.randomrate.CHAT` / `sampleRateState.randomrate.PLAYBACK` を false に戻す。事前に有効化されていた GLITCH.CHAT / randomrate は維持する。`WEBRTC` コマンド由来の通話は終了しない。
6. 停止後、次の成功通知が来れば新しいシナリオを開始する。5秒待機中の再検出は新しいシナリオを開始しない（停止後に改めて開始）。

以前の実装にあった M5 rotation の点滅、recent/today/yesterday バッファの再生、40秒後の `stopStream()`、顔認識ブロックの通知は削除済み。`faceDetectScenario.json` も削除したため、シナリオステップの実行は行わない。

CHAT は停止時の `execStop("all")` で停止する。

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

成功通知:

```json
{
  "type": "faceDetectFromClient",
  "data": {
    "detected": true,
    "x": 120,
    "width": 80,
    "height": 80,
    "expression": "neutral"
  }
}
```

失敗通知:

```json
{
  "type": "faceDetectFromClient",
  "data": { "detected": false }
}
```

- 認識成立後は検出ループごとに成功通知を送信する（`detection.box` の `{x, width, height, expression}`。`y` は未送信）。`expression` は面積最大の主顔から `selectExpression()` で選ぶ。非 neutral は確率55%以上かつ2位と10ポイント差がある場合だけ採用し、それ以外は `neutral` にする。顔が無い・正面から外れた周期は `{detected: false}` を送る。最後の成功から10秒を超えると失敗通知は送らない。
- サーバーは送信元が登録済みで `facedetection: true` のときだけ受け付け、接続単位で250msのレート制限を行う。`detected` は必須で、成功時は座標が有限数であること、`expression` が7クラスであることを検証する。`receiveFaceDetectResult` は成功通知でシナリオ開始／継続を判定し、失敗通知が2回連続すると5秒後の停止タイマーを設置する。カウンタ加算はシナリオ開始時だけ行う。`neutral` / `surprised` と `sad` / `angry` / `fearful` / `disgusted` のとき CHAT と PLAYBACK を開始し、`surprised` は CHAT / PLAYBACK の randomrate も有効化し、負の4表情は CHAT 開始前に（まだ無効なら）GLITCH.CHAT を有効化し、このシナリオが有効化した場合だけ停止時に解除する。`neutral` / `surprised` / `happy` は既存の GLITCH.CHAT を解除する。`happy` のときは WebRTC 通話と CHAT を同時に開始する。`expression` が無い場合は録画と停止判定のみ行う（停止は2回連続失敗の5秒後）。

### サーバー → クライアント: `faceDetectBlockFromServer`（現状未使用）

フロントの `blockFaceDetection(durationMs)` を呼ぶハンドラは残っているが、サーバー側の時間計算・送信実装は削除済みのため、このメッセージは送信されない。

---

## 挙動タイムライン（認識成立時）

以下は推論・描画時間を無視した最短ケースの目安。

```
T=0.00s   正面に入る（frontalSince 記録。emit はまだしない）
T≈0.30s   次の検出でも正面 → 認識成立（主顔の確信度を考慮した表情を付けて成功通知）
          - フロントは {detected: true, x, width, height, expression} を送信
          - バックエンドは送信元・detected・expression・レート制限を検証して receiveFaceDetectResult を実行
T≈0.30s   サーバー: faceDetect カウンタ加算 → シナリオ開始
          - 30チャンク録画リクエスト（認識時は停止しない）
          - sad / angry / fearful / disgusted は GLITCH.CHAT 有効化
          - neutral / surprised と上記4表情は CHAT + PLAYBACK を即時開始
          - surprised は CHAT / PLAYBACK randomrate を停止まで有効化
          - neutral / surprised / happy は既存の GLITCH.CHAT を解除
          - happy は WebRTC 通話と CHAT を即時開始（PLAYBACK なし）
T≈3.30s   CHAT の送出先を全クライアントへ拡大
T以降     認識成立後は検出ループごとに成功／失敗を通知。成功が来るたびに連続失敗回数をリセット
T_loss+ε  2回連続失敗（または通知が10秒途絶）を検知
T_loss+5s execStop("all")・WebRTC 通話終了、このシナリオが有効化した GLITCH.CHAT / CHAT・PLAYBACK randomrate を解除
```

---

## 既知の挙動・留意点

- **確定タイミング**: 検出周期は「推論・描画時間 + 300ms」で、確認は「正面判定開始から 200ms 以上経過した最初の検出サイクル」で行われる。正面を向いてから成立までは、推論・描画時間を含めて **0.6秒以上**かかることがある（検出周期が推論・描画時間に依存するため）。
- **表情は確信度を考慮して送信**: `withFaceExpressions()` の結果を `selectExpression()` に渡し、`neutral` が最大ならそのまま、非 neutral は確率55%以上かつ2位と10ポイント差がある場合だけ採用する。満たさない場合は `neutral` に丸める。フロント側の表情 `switch` はコメントアウト中だが、選んだラベルは送信する。バックエンドは `neutral` / `surprised` と `sad` / `angry` / `fearful` / `disgusted` で CHAT と PLAYBACK を開始し、`surprised` は CHAT / PLAYBACK の randomrate も有効化する。`happy` は WebRTC 通話と CHAT を同時に開始する。負の4表情は、まだ無効な場合だけ GLITCH.CHAT を有効化し、このシナリオが有効化した場合だけ停止時に解除する。`neutral` / `surprised` / `happy` は既存の GLITCH.CHAT を解除する。認識成立後は `wasFrontal = true` の間、検出ループごとに成功通知を送る。スナップショット呼び出しは現在コメントアウト。ランドマークは描画に加えて正面判定（顎・鼻先）に使用する。
- **`detection.box.y` は未送信**: 縦位置が必要になったら追加する。
- **顔認識ブロック通知は未使用**: サーバー側の時間計算・送信は削除済み。フロントの `blockFaceDetection` / `faceDetectBlockFromServer` ハンドラは残っているが到達しない。
- **点滅オーバーレイは削除済み**: 以前の `#faceFlash`（全画面白黒点滅）と `FLASH_DISABLE_MS` は実装から削除した。M5 の点滅・回転シーケンスも削除済み（リレー制御 `m5Switch` / `m5Test` はコマンド用途で `m5Access` に残っている）。
- **yesterday 再生は削除済み**: `faceDetectScenario` から today / yesterday の判定・再生処理を削除した。`itsukiState.faceDetect.yesterdayLoaded` は本シナリオでは使わない。
- **`availableBuffersState` は削除済み**: 候補バッファの状態管理は `faceDetectScenario` から削除した。
- **`/1`・`/2` も既定で有効**: URL だけで OFF にはならない。停止したい場合は `FACEDETECT` を入力する（設定は端末ID + URL パス単位で保存される）。
- **保存キーは端末ID + URL パス**: フロントが localStorage に保存した `deviceId` を `connectFromClient` で送り、その端末だけの FACEDETECT 状態として保存する。同一 IP・同一パスの複数端末や nginx 経由でも分離される。端末ID未対応のクライアントは従来どおり IP + URL パス。端末IDがある場合も、新しいキーが未保存の間は旧 IP + パスキーを参照する。
- **複数顔は面積最大の主顔**: `pickPrimaryFace()` で面積最大の顔を選ぶ。面積が同じ場合は検出スコアが高い方。小型の背景の顔やポスターより、画面内で大きい顔を優先する。
- **再接続時は正面確認をリセット**: `socket.ts` の `connected` で `resetFaceDetectionTracking()` を呼ぶ。切断中に `wasFrontal = true` になった場合でも、再接続後に次の正面確認で新しい接続 ID へ再送される。
- **録画要求はシナリオ開始時に1回**: `recordEmit` の `currentState.RECORD` ガードはコメントアウトされている。ただし `receiveFaceDetectResult` はシナリオ実行中の成功通知で再セットアップしないため、本シナリオからの録画要求は「検出停止→5秒停止→次の認識」まで1回に制限される。
- **検出停止から5秒で停止**: シナリオ実行中は成功通知のたびに連続失敗回数を0に戻す。失敗通知が2回連続するか、成功通知が `SILENCE_TIMEOUT_MS = 10秒` 途絶すると「検出停止」と判定し、`STOP_DELAY_MS = 5秒` 後に `execStop("all")` を実行して全停止する。停止待ちの5秒間に再検出しても停止はキャンセルしない。停止後は次の成功通知で新しいシナリオを開始できる。20秒の固定ガードは廃止した。
- **GLITCH は CHAT のみ**: `sad` / `angry` / `fearful` / `disgusted` では、`glitchState.glitch.CHAT` がまだ false のときだけ true にし、その場合に限り停止時に false へ戻す（PLAYBACK / TIMELAPSE は変更しない）。`neutral` / `surprised` / `happy` では、既に true なら false にする（停止時に戻さない）。いずれも `glitchChange` を経由しないため `GLITCH: true` の stringEmit は発生しない。
- **CHAT / PLAYBACK randomrate の一時有効化**: `surprised` では、`sampleRateState.randomrate.CHAT` / `.PLAYBACK` がまだ false のストリームだけ true にし、ストリームごとの所有権マーカー `faceDetectRandomRateState.CHAT` / `.PLAYBACK` を立てる。停止時に、このシナリオが有効化したストリームだけ false に戻す。事前に有効化されていたストリームは維持する。対象は CHAT / PLAYBACK で、TIMELAPSE / EMPTY は変更せず、`neutral` / `happy` と負の4表情でも変更しない。`chatReceive` / `execStream` は各ストリームのチャンク送信時にフラグを参照するため、既に再生中の CHAT / PLAYBACK にも次のチャンクから反映される。再起動時に true が残らないよう、`state:faceDetectRandomRate` のマーカーが true のストリームを `resetRuntimeStreamState()` が false に戻す。
- **neutral / surprised / 負の4表情の PLAYBACK**: `execStreamPreparation("PLAYBACK", detectedClientId ?? "all")` を録画完了前に呼ぶため、開始時点で存在する PLAYBACK バッファを stream 対応端末全体へ送出する。30チャンク録画の完了を待って新しいバッファを再生する処理は行わない。
- **happy の WebRTC 通話**: 検出端末が offerer、SnowLeopard / noStream を除く接続端末からランダムに選んだ1台が answerer。WebRTC 通話は認識時に即時開始し、同じタイミングで CHAT も開始する（CHAT の送出先拡大は3秒後）。映像・音声は端末間の P2P で、サーバはシグナリングのみ。TURN / STUN は使わない。顔認識由来の通話は検出停止の5秒後に `webRtcCallEndFromServer` で終了する（`WEBRTC` コマンド由来の通話は維持）。相手候補がいない場合は通話しない。詳細は [webRtcCall.md](./webRtcCall.md)。
- **送信元検証・レート制限あり**: サーバーは `faceDetectFromClient` を、`clientState.client[id]` が登録済みかつ `facedetection === true` の端末だけから受け付ける。接続単位で250msのレート制限を行い、`expression` は7クラスに限定する。`detected` は必須で、成功時は座標 `x` / `width` / `height` が有限数であることを検証し、範囲は検証しない。失敗通知は `{detected: false}` だけでよい。`expression` は CHAT / PLAYBACK 開始、GLITCH 有効化、WebRTC 通話開始の判定に使われる。
- **検出ループの例外は再試行**: `detectLoop()` は1周期分の `detectOnce()` を `try/catch/finally` で囲み、推論・描画が失敗しても `finally` で次周期をスケジュールする。失敗時は `frontalSince` を破棄し、失敗をまたいで正面を確定しない。
- **テスト範囲**: `isFaceDetectData` のバリデーション（detected 必須、成功時の座標、expression 7クラス、失敗通知）、`clientSettings`、フロントの `clientSettingsFromServer` / `connected` ハンドラ、`FACEDETECT` の `receiveEnter` / `execEnter` / 再接続時の復元 / ナイトモード中の強制OFF、`faceDetectPersistence` の端末IDキー・旧キー参照、`connectFromClient` の deviceId 分離と既定ON、`receiveFaceDetectResult` の neutral / surprised / 負の感情4表情（CHAT + PLAYBACK、GLITCH の所有権と neutral / surprised / happy による解除、surprised の CHAT / PLAYBACK randomrate、認識時は停止しない） / happy（WebRTC 通話と CHAT の同時開始・停止時の終了） / 非対象表情 の分岐、1回の失敗では停止しない継続判定、2回連続失敗から5秒後の停止、5秒待機中の再検出でも停止、通知途絶時の停止、20秒経過後も検出継続中は停止しないこと（`test/scenario/faceDetectScenario.test.ts`）、起動時の CHAT / PLAYBACK randomrate 残留解除（`test/state/startupState.test.ts`）、`callSession` の通話開始・中継・終了（`test/webRTC/callSession.test.ts`）、`faceApi` の推論失敗からの復旧と成功/失敗の定期通知（`test/faceApi/faceDetectLoop.test.ts`）、表情選択と主顔選択（`test/faceApi/faceSelection.test.ts`）、端末ID生成（`test/clientId/deviceId.test.ts`）にテストがある。

---

## 旧仕様からの変更点（このドキュメントの更新内容）

- 顔認識後の停止方式を「実行開始から20秒の固定ガード」から「検出ループごとの成功／失敗通知・2回連続失敗（または通知途絶）から5秒後停止」に変更。フロントは成功・失敗の両方を定期送信し、1回の取りこぼしでは `wasFrontal` を落とさない。失敗通知は最終検出から10秒で止める。シナリオ実行中の成功通知ではセットアップを再実行せず、連続失敗回数だけリセットする。カウンタはシナリオ開始時だけ加算する。
- 旧・来訪フラグ方式（`personDetectState` の 15分タイマー、`POST /api/persondetect`、`personDetectState.flag` との AND）は廃止。`app.ts` のハンドラはコメントアウトで残置。
- 起動条件に `FACEDETECT` コマンドを追加。入力端末の `facedetection` をトグルする。
- `FACEDETECT` の状態は `clientState.faceDetectCommand` に保存し、Redis の `state:faceDetectCommand` で再接続・再起動後も復元する。
- 送信間引きは 30秒クールダウン方式から「正面 200ms 継続の確認 + 認識成立後の成功／失敗の定期送信」に変更。全画面の点滅オーバーレイ（`#faceFlash`）は削除した（`faceDetectBlockFromServer` は未使用）。
- 検出ループの待ち時間は 100ms → 250ms → 300ms に間引き。
- 認識時のサーバー処理は「ランダムな過去タイムスタンプの PLAYBACK 再生」を経て、現在は「30チャンク録画要求（認識時は停止しない）・neutral / surprised と sad / angry / fearful / disgusted 時の CHAT + PLAYBACK 即時開始・surprised 時の CHAT / PLAYBACK randomrate・happy 時の WebRTC 通話と同時の CHAT 開始」に変更。
- 表情分岐を `wsServer` から `receiveFaceDetectResult` へ移動。全表情で共通処理（録画・停止判定）を実行し、`neutral` / `surprised` と `sad` / `angry` / `fearful` / `disgusted` のとき CHAT と PLAYBACK、`surprised` のとき CHAT / PLAYBACK randomrate、`happy` のとき WebRTC 通話と CHAT を開始する。
- `sad` / `angry` / `fearful` / `disgusted` の認識時に `glitchState.glitch.CHAT` を有効化し、neutral と同じ CHAT + PLAYBACK 開始処理を行うように変更。CHAT のグリッチは、このシナリオが有効化した場合だけ停止時に解除する。
- 当初は `happy` / `surprised` の認識時に検出端末とランダムなもう1台の間で WebRTC 通話（双方向の音声+映像、P2P、TURN/STUN なし）を即時開始し、5秒後に CHAT を開始していた。現在は `happy` のみ WebRTC 通話と CHAT を同時に開始する。`WEBRTC` コマンドからも同じ通話を開始できるが、コマンド由来の通話は停止時でも終了しない。詳細は [webRtcCall.md](./webRtcCall.md)。
- `neutral` / `sad` / `angry` / `fearful` / `disgusted` の認識時に CHAT と PLAYBACK を開始するように変更。PLAYBACK は通常の `PLAYBACK` コマンドと同じ経路で stream 対応端末全体へ送出する。
- `surprised` の分岐を WebRTC から CHAT + PLAYBACK（CHAT / PLAYBACK randomrate 付き）に変更し、`neutral` / `surprised` / `happy` では既存の GLITCH.CHAT を解除するように変更。randomrate の所有権マーカーを CHAT / PLAYBACK のストリーム別に拡張した。
- 旧: `faceDetectScenario` に多重実行ガードを追加し、20秒時点で `execStop("all")` による全停止を行う方式だった。現在は検出停止判定から5秒後に停止する方式へ変更している。
- 顔認識の既定値を全クライアントで ON に変更。ナイトモード中は `facedetection` を強制 OFF にし、`FACEDETECT` コマンドでも ON にできないようにした（保存値は維持し、解除時に復元）。

---

## 関連ファイル一覧

### バックエンド

- `packages/backend/src/cmd/receiveEnter.ts` — `FACEDETECT` のコマンド判定
- `packages/backend/src/cmd/execEnter.ts` — `facedetection` のトグルと設定送信
- `packages/backend/src/clientSetting/faceDetectPersistence.ts` — `FACEDETECT` 状態の保存キー・復元・保存（端末ID / 旧IPキー）
- `packages/backend/src/state/states/clientState.ts` — `faceDetectCommand` の永続化
- `packages/backend/src/state/states/faceDetectRandomRateState.ts` — CHAT / PLAYBACK randomrate の所有権マーカー
- `packages/backend/src/state/startupState.ts` — 再起動時の randomrate 残留解除
- `packages/backend/src/clientSetting/connectFromClient.ts` — 接続時の `client.facedetection` と `deviceId` の決定
- `packages/backend/src/socket/faceDetectGuard.ts` — `faceDetectFromClient` の送信元チェックとレート制限
- `packages/backend/src/faceExpression.ts` — `expression` の7クラス定義と検証
- `packages/backend/src/clientSetting/clientSettingsEmit.ts` — `clientSettingsFromServer` の送信（接続時 / `FACEDETECT`）
- `packages/backend/src/socket/wsServer.ts` — 接続時送信、`faceDetectFromClient` 受信処理、WebRTC シグナリング中継
- `packages/backend/src/scenario/faceDetectScenario.ts` — 認識後の処理（録画要求・neutral/surprised/負の表情の CHAT/PLAYBACK・surprised の CHAT/PLAYBACK randomrate・happy の WebRTC と同時の CHAT・検出停止の5秒後の停止/通話終了/解除）
- `packages/backend/src/cmd/execStreamPreparation.ts` — neutral / surprised / 負の4表情時の PLAYBACK 開始
- `packages/backend/src/webRTC/callSession.ts` — 通話セッションと offer/answer/ICE の中継
- `packages/backend/static/models/` — face-api.js モデルファイル

### フロントエンド

- `packages/frontend/src/faceApi/index.ts` — 顔検出・正面判定・スナップショットの実装本体
- `packages/frontend/src/faceApi/faceSelection.ts` — 表情の確信度判定と主顔選択
- `packages/frontend/src/clientId.ts` — localStorage に保存する端末ID
- `packages/frontend/src/socket.ts` — `clientSettingsFromServer` / `faceDetectBlockFromServer` / `connected` ハンドラ、WebRTC 通話クライアント初期化
- `packages/frontend/src/webRTC/callClient.ts` — 通話の offer/answer/ICE 処理と全画面映像表示
- `packages/frontend/public/models/` — face-api.js モデルファイル
