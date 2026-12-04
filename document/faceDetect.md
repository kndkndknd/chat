# 顔認識（face-api.js）実装ドキュメント

`face-api.js` を用いたフロント側のリアルタイム顔検出・正面判定と、それを通知として受け取るバックエンドの共通処理（`faceDetectScenario`）の実装説明。

- 顔検出はクライアント（ブラウザ）側で実行する。**個人識別は行わず**、顔の有無・向き（正面度）・表情ラベルを扱う。
- 正面判定が `FRONTAL_CONFIRM_MS = 200ms` 継続した時点でサーバーへ通知し、サーバーは全ストリーム停止・10秒録画の要求を行い、`expression` が `neutral` / `happy` / `surprised` / `sad` / `angry` / `fearful` / `disgusted` のとき CHAT を開始する。`neutral` と負の4表情ではさらに PLAYBACK を開始し、負の4表情では GLITCH.CHAT も有効化してガード終了時に解除する。`happy` と `surprised` ではさらに検出端末とランダムなもう1台の間で WebRTC 通話を開始する。実行後60秒間は多重実行をガードし、60秒時点で全停止・顔認識から開始した WebRTC 通話の終了・GLITCH.CHAT 解除を行う。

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
                                                        ▼ 最大確率の表情を付けて emit（neutral 以外も送信）
faceDetectFromClient <──────────────────────────────────┘
  { x, width, height, expression }
  │
  ├─ countersRedis.increment("faceDetect")（非同期）
  │
  ▼ 全表情で実行
faceDetectScenario(expression, id)
  ├─ 全ストリーム停止（execStop）
  ├─ recordEmit(id, false)          … 検出端末に10秒間の録画リクエスト
  ├─ expression 分岐
  │    ├─ neutral / sad / angry / fearful / disgusted は CHAT + PLAYBACK 開始
  │    │    （CHAT: 検出端末へ chatReqEmit / 5秒後に target を全端末へ）
  │    ├─ sad / angry / fearful / disgusted は GLITCH.CHAT も有効化（PLAYBACK / TIMELAPSE は変更しない）
  │    └─ happy / surprised は CHAT + WebRTC 通話を開始
  └─ 60秒間の多重実行ガード → 60秒後に execStop("all")・WebRTC 通話終了・GLITCH.CHAT 解除
```

---

## モデルファイル

`packages/frontend/public/models/` に配置し、ビルド時に `packages/backend/static/models/` へコピーされる（static 側も git 管理されている）。

- `tiny_face_detector_model-*` — 顔検出
- `face_landmark_68_tiny_model-*` — 68点ランドマーク
- `face_expression_model-*` — 表情認識（最大確率のラベルで分岐。`neutral` / `sad` / `angry` / `fearful` / `disgusted` は CHAT と PLAYBACK を開始し、負の4表情は GLITCH.CHAT も有効化。`happy` / `surprised` は CHAT と WebRTC 通話を開始）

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
  - すでに `frontalSince` があり、`Date.now() - frontalSince >= FRONTAL_CONFIRM_MS` なら**認識成立**。先頭顔（`resized[0]`）の最大確率の表情を `expression` として付けて送信する:
    1. `faceDetectFromClient` を `{x, width, height, expression}` で送信（`detection.box` の値。`y` は送らない）
    2. `showCapturedFrame()` でカメラ映像を1フレームだけ全画面に1秒間表示（現在の作業ツリーでは呼び出しをコメントアウト）
    3. `wasFrontal = true`
  - 現在、フロント側の表情 `switch` はコメントアウトされており、`neutral` 以外の表情でも同じペイロードを送信する。`neutral` 以外をどう扱うかはバックエンドの `faceDetectScenario` 内の `switch` で判定する。
- **neutral 以外の表情**: 送信自体は行われ、バックエンドの `faceDetectScenario` も実行される。`neutral` と `sad` / `angry` / `fearful` / `disgusted` は CHAT と PLAYBACK を開始し（負の4表情は GLITCH.CHAT も有効化）、`happy` / `surprised` は CHAT と WebRTC 通話を開始する。`wasFrontal` は true になるため、正面を向いたまま再送されない（顔をそらして戻ると再送）。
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
  2. 表情による分岐はせず、`await faceDetectScenario(data.expression, id)` を全表情で実行
  3. 表情ごとの処理は `faceDetectScenario` 内の `switch` で行う

### `scenario/faceDetectScenario.ts`

`faceDetectScenario(expression, detectedClientId?)` の処理フロー:

1. `guardActive` が true なら早期 return（実行開始から60秒間）。
2. `execStop(pickClientId() ?? "all")` で再生中ストリーム・コマンドを全停止。
3. `recordEmit(detectedClientId, false)` で検出端末に録画リクエスト（PLAYBACK / `recordIndex` 採番 / timeout 10秒）。`currentState.RECORD` ガードはコメントアウトされており、毎回実行される。
4. `expression` で分岐する。`neutral` / `sad` / `angry` / `fearful` / `disgusted` のときは CHAT と PLAYBACK を開始する。CHAT は `detectedClientId` があればその端末に `chatReqEmit(id)`、なければ全体へ要求し、`streamState.target.CHAT` は 5秒後に全クライアントへ戻す。PLAYBACK は `execStreamPreparation("PLAYBACK", detectedClientId ?? "all")` で開始する（通常の PLAYBACK コマンドと同じく stream 対応端末全体）。`sad` / `angry` / `fearful` / `disgusted` では CHAT 開始前に `glitchState.glitch.CHAT = true` で GLITCH の CHAT だけを有効化する（PLAYBACK / TIMELAPSE は変更しない）。`happy` / `surprised` のときは CHAT を開始し、さらに `startWebRtcCall(detectedClientId)` で WebRTC 通話を開始する（相手は SnowLeopard / noStream を除く接続端末からランダム）。`expression` がない場合は `switch` 内では何もしない（停止・録画・ガードは `expression` によらず共通で実行される）。
5. 実行開始から60秒時点で `execStop("all")` を実行して全停止し、顔認識から開始した WebRTC 通話を終了し（`endWebRtcCallIfOrigin("faceDetect", "guard")`）、`glitchState.glitch.CHAT = false` に戻してガードを解除する。`WEBRTC` コマンド由来の通話は終了しない。

以前の実装にあった M5 rotation の点滅、recent/today/yesterday バッファの再生、40秒後の `stopStream()`、顔認識ブロックの通知は削除済み。`faceDetectScenario.json` も削除したため、シナリオステップの実行は行わない。

なお CHAT の停止処理は残していないため、`currentState.stream.CHAT` は次の停止コマンドや別の `execStop` まで true のままになる。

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
  "data": { "x": 120, "width": 80, "height": 80, "expression": "neutral" }
}
```

- 正面が 200ms 継続して認識成立した瞬間に送信（`detection.box` の `{x, width, height, expression}`。`y` は未送信）。`expression` は先頭顔の最大確率の表情ラベル。現在のフロントは全表情で送信する（表情 `switch` はコメントアウト中）。顔をそらして再度正面になると再送される。
- サーバーはカウンタ加算を開始した後、`faceDetectScenario(data.expression, id)` を全表情で実行する（加算の完了は待たない）。`neutral` / `sad` / `angry` / `fearful` / `disgusted` のとき CHAT と PLAYBACK を開始し、負の4表情は CHAT 開始前に GLITCH.CHAT を有効化し、ガード終了時に解除する。`happy` / `surprised` のときは CHAT と WebRTC 通話を開始する。`expression` が無い場合は停止・録画・60秒ガードのみ行う。

### サーバー → クライアント: `faceDetectBlockFromServer`（現状未使用）

フロントの `blockFaceDetection(durationMs)` を呼ぶハンドラは残っているが、サーバー側の時間計算・送信実装は削除済みのため、このメッセージは送信されない。

---

## 挙動タイムライン（認識成立時）

以下は推論・描画時間を無視した最短ケースの目安。

```
T=0.00s   正面に入る（frontalSince 記録。emit はまだしない）
T≈0.30s   次の検出でも正面 → 認識成立（最大確率の表情を付けて emit）
          - フロントは全表情で faceDetectFromClient を送信（表情 switch はコメントアウト中）
          - バックエンドは全表情で faceDetectScenario を実行
T≈0.30s   サーバー: faceDetect カウンタ加算 → faceDetectScenario
          - 全停止 → 10秒録画リクエスト
          - sad / angry / fearful / disgusted は GLITCH.CHAT 有効化
          - neutral と上記4表情は CHAT + PLAYBACK 開始
          - happy / surprised は CHAT 開始 + WebRTC 通話開始
          - 60秒間の多重実行ガード開始
T≈5.30s   CHAT の送出先を全クライアントへ拡大（CHAT 開始時のみ）
T≈60.30s  execStop("all")・WebRTC 通話終了、GLITCH.CHAT を解除してガード解除
```

---

## 既知の挙動・留意点

- **確定タイミング**: 検出周期は「推論・描画時間 + 300ms」で、確認は「正面判定開始から 200ms 以上経過した最初の検出サイクル」で行われる。正面を向いてから成立までは、推論・描画時間を含めて **0.6秒以上**かかることがある（検出周期が推論・描画時間に依存するため）。
- **表情ラベルは常に送信し、バックエンドで分岐**: `withFaceExpressions()` の結果から最大確率のラベルを取得して `faceDetectFromClient` に付与する。現在フロント側の `switch` はコメントアウトされており、全表情で送信する。バックエンドは全表情で `faceDetectScenario` を実行し、`neutral` / `sad` / `angry` / `fearful` / `disgusted` のとき CHAT と PLAYBACK を開始する。負の4表情では CHAT 開始前に `glitchState.glitch.CHAT = true` で GLITCH の CHAT を有効化し、ガード終了時に false へ戻す。`happy` / `surprised` のときは CHAT と WebRTC 通話を開始する。`wasFrontal = true` になるため正面継続中は再送されず、顔をそらして戻ると再送される。スナップショット呼び出しは現在コメントアウト。ランドマークは描画に加えて正面判定（顎・鼻先）に使用する。
- **`detection.box.y` は未送信**: 縦位置が必要になったら追加する。
- **顔認識ブロック通知は未使用**: サーバー側の時間計算・送信は削除済み。フロントの `blockFaceDetection` / `faceDetectBlockFromServer` ハンドラは残っているが到達しない。
- **点滅オーバーレイは削除済み**: 以前の `#faceFlash`（全画面白黒点滅）と `FLASH_DISABLE_MS` は実装から削除した。M5 の点滅・回転シーケンスも削除済み（リレー制御 `m5Switch` / `m5Test` はコマンド用途で `m5Access` に残っている）。
- **yesterday 再生は削除済み**: `faceDetectScenario` から today / yesterday の判定・再生処理を削除した。`itsukiState.faceDetect.yesterdayLoaded` は本シナリオでは使わない。
- **`availableBuffersState` は削除済み**: 候補バッファの状態管理は `faceDetectScenario` から削除した。
- **`/1`・`/2` は URL だけでは無効**: `FACEDETECT` コマンドで有効化できる。URL で常時有効にするには `connectFromClient.ts` のコメントアウトされた `facedetection` 行を復活させ、直後の `const facedetection = false;` を削除する。
- **保存キーの制約**: `faceDetectCommand` は IP アドレス + URL パスで識別する。IP が変わると保存値は引き継がれず、同じ IP・同じパスの複数端末は同じ状態を共有する。
- **複数顔は先頭のみ**: `resized[0]` だけを使う。
- **録画ガードなし**: `recordEmit` の `currentState.RECORD` ガードはコメントアウトされている。ただし `faceDetectScenario` の60秒ガードにより、本シナリオからの録画要求は60秒に1回に制限される。
- **60秒の多重実行ガード**: 実行開始から60秒間は `guardActive` が true のため、再認識・再送があっても `faceDetectScenario` は早期 return する（カウンタ加算とログは wsServer 側で行われる）。60秒時点で `execStop("all")` を実行して全停止し、ガードを解除する。60秒を過ぎると次の認識で再実行できる。ガードは非 neutral の認識でも開始される。
- **GLITCH は CHAT のみ・ガード終了で解除**: `sad` / `angry` / `fearful` / `disgusted` では `glitchState.glitch.CHAT = true` のみを設定する（PLAYBACK / TIMELAPSE は変更しない）。`glitchState` は Redis に永続化されるが、60秒ガード終了時に `glitchState.glitch.CHAT = false` へ戻す。ガードは全表情で開始されるため、neutral / happy / surprised の実行でも60秒後に GLITCH.CHAT は false になる（元から false なら変化なし）。`glitchChange` を経由しないため `GLITCH: true` の stringEmit は発生しない。
- **neutral / 負の4表情の PLAYBACK**: `execStreamPreparation("PLAYBACK", detectedClientId ?? "all")` を録画完了前に呼ぶため、開始時点で存在する PLAYBACK バッファを stream 対応端末全体へ送出する。10秒録画の完了を待って新しいバッファを再生する処理は行わない。
- **happy / surprised の WebRTC 通話**: 検出端末が offerer、SnowLeopard / noStream を除く接続端末からランダムに選んだ1台が answerer。映像・音声は端末間の P2P で、サーバはシグナリングのみ。TURN / STUN は使わない。顔認識由来の通話は60秒ガード終了時に `webRtcCallEndFromServer` で終了する（`WEBRTC` コマンド由来の通話は維持）。相手候補がいない場合は通話しない。詳細は [webRtcCall.md](./webRtcCall.md)。
- **送信元の検証なし**: サーバーは `faceDetectFromClient` の送信元が `facedetection: true` かを確認せず、座標の範囲も検証しない。`x` / `width` / `height` は検証とログ以外に使われず、`expression` は CHAT / PLAYBACK 開始、GLITCH 有効化、WebRTC 通話開始の判定に使われる（停止・録画・ガードは全表情で実行される）。
- **検出ループの例外**: `detectAllFaces` が reject すると `detectLoop` に try/catch がなく、次回の `setTimeout` に到達しないため検出が停止する。`initFaceDetection()` は `detectLoop()` を await していないため、呼び出し元の `.catch` でも拾えない。`active` は true のままなので、同じ `facedetection: true` の再送では `initFaceDetection()` が早期 return し、復旧しない。
- **テスト範囲**: `isFaceDetectData` のバリデーション、`clientSettings`、フロントの `clientSettingsFromServer` ハンドラ、`FACEDETECT` の `receiveEnter` / `execEnter` / 再接続時の復元、`faceDetectScenario` の neutral / 負の感情4表情（CHAT + PLAYBACK、負は GLITCH.CHAT 有効化・ガード終了時解除） / happy と surprised（CHAT + WebRTC 通話開始・ガード終了時終了） / 非対象表情 の分岐と60秒ガード（`test/scenario/faceDetectScenario.test.ts`）、`callSession` の通話開始・中継・終了（`test/webRTC/callSession.test.ts`）にはテストがある。`faceApi` の自動テストはない。

---

## 旧仕様からの変更点（このドキュメントの更新内容）

- 旧・来訪フラグ方式（`personDetectState` の 15分タイマー、`POST /api/persondetect`、`personDetectState.flag` との AND）は廃止。`app.ts` のハンドラはコメントアウトで残置。
- 起動条件に `FACEDETECT` コマンドを追加。入力端末の `facedetection` をトグルする。
- `FACEDETECT` の状態は `clientState.faceDetectCommand` に保存し、Redis の `state:faceDetectCommand` で再接続・再起動後も復元する。
- 送信間引きは 30秒クールダウン方式から「正面 200ms 継続の確認 + 連続正面中の再送抑止」に変更。全画面の点滅オーバーレイ（`#faceFlash`）は削除した（`faceDetectBlockFromServer` は未使用）。
- 検出ループの待ち時間は 100ms → 250ms → 300ms に間引き。
- 認識時のサーバー処理は「ランダムな過去タイムスタンプの PLAYBACK 再生」を経て、現在は「全停止・10秒録画要求・neutral / sad / angry / fearful / disgusted 時の CHAT + PLAYBACK 開始・happy / surprised 時の CHAT + WebRTC 通話開始」に変更。
- 表情分岐を `wsServer` から `faceDetectScenario` へ移動。全表情で共通処理（全停止・録画・60秒ガード）を実行し、`neutral` と `sad` / `angry` / `fearful` / `disgusted` のとき CHAT と PLAYBACK、`happy` / `surprised` のとき CHAT と WebRTC 通話を開始する。
- `sad` / `angry` / `fearful` / `disgusted` の認識時に `glitchState.glitch.CHAT` を有効化し、neutral と同じ CHAT + PLAYBACK 開始処理を行うように変更。CHAT のグリッチは60秒ガード終了時に解除する。
- `happy` / `surprised` の認識時に CHAT を開始し、検出端末とランダムなもう1台の間で WebRTC 通話（双方向の音声+映像、P2P、TURN/STUN なし）を開始し、60秒ガード終了時に通話を終了するように変更。`WEBRTC` コマンドからも同じ通話を開始できるが、コマンド由来の通話はガード終了では終了しない。詳細は [webRtcCall.md](./webRtcCall.md)。
- `neutral` / `sad` / `angry` / `fearful` / `disgusted` の認識時に CHAT と PLAYBACK を開始するように変更。PLAYBACK は通常の `PLAYBACK` コマンドと同じ経路で stream 対応端末全体へ送出する。
- `faceDetectScenario` に多重実行ガードを追加し、60秒時点で `execStop("all")` による全停止を行うように変更（当初は20秒）。

---

## 関連ファイル一覧

### バックエンド

- `packages/backend/src/cmd/receiveEnter.ts` — `FACEDETECT` のコマンド判定
- `packages/backend/src/cmd/execEnter.ts` — `facedetection` のトグルと設定送信
- `packages/backend/src/clientSetting/faceDetectPersistence.ts` — `FACEDETECT` 状態の保存キー・復元・保存
- `packages/backend/src/state/states/clientState.ts` — `faceDetectCommand` の永続化
- `packages/backend/src/clientSetting/connectFromClient.ts` — 接続時の `client.facedetection` 決定
- `packages/backend/src/clientSetting/clientSettingsEmit.ts` — `clientSettingsFromServer` の送信（接続時 / `FACEDETECT`）
- `packages/backend/src/socket/wsServer.ts` — 接続時送信、`faceDetectFromClient` 受信処理、WebRTC シグナリング中継
- `packages/backend/src/scenario/faceDetectScenario.ts` — 認識後の共通処理（全停止・CHAT/PLAYBACK 開始・録画要求・happy/surprised 時の CHAT/通話開始・終了）
- `packages/backend/src/cmd/execStreamPreparation.ts` — neutral / 負の4表情時の PLAYBACK 開始
- `packages/backend/src/webRTC/callSession.ts` — 通話セッションと offer/answer/ICE の中継
- `packages/backend/static/models/` — face-api.js モデルファイル

### フロントエンド

- `packages/frontend/src/faceApi/index.ts` — 顔検出・正面判定・スナップショットの実装本体
- `packages/frontend/src/socket.ts` — `clientSettingsFromServer` / `faceDetectBlockFromServer` ハンドラ、WebRTC 通話クライアント初期化
- `packages/frontend/src/webRTC/callClient.ts` — 通話の offer/answer/ICE 処理と全画面映像表示
- `packages/frontend/public/models/` — face-api.js モデルファイル
