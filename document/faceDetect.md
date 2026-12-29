# 顔検出・複数顔通知（face-api.js）

`face-api.js` を用いたブラウザ側の顔検出と、検出結果をバックエンドへ通知する仕様。

- 個人識別は行わない。顔の検出・表情ラベル・スコアだけを扱う。
- 正面判定によるゲートは行わない。横顔・斜め顔も検出されれば通知対象。
- 複数顔を検出し、1回の検出につき1つの `faces` 配列として通知する。
- 顔検出をトリガーにしたシナリオ実行は行わない。
- 表情（代表顔）に応じて検出端末へコマンドを実行する（`neutral`: 200〜20000Hz のランダムなサイン波、`disgusted`: `WHITENOISE`、`sad`: `FEEDBACK`、`angry`: `CLICK`、`happy`: 検出端末が保持している最新の chat 用1チャンクを音声+映像で再生し、通常の `CHAT` コマンドも検出端末のみを宛先に同時実行、`fearful` / `surprised`: 顔認識ON時に届いて保存した各ストリームの音声・画像バッファから1件をランダムに選んで再生し、そのストリームも通常のストリームコマンドとして開始）。
- 白黒点滅・スナップショット表示は行わない。

---

## 1. モデル

`packages/frontend/public/models/` に配置し、ビルド時に
`packages/backend/static/models/` へコピーされる。

- `tiny_face_detector_model-*` — 顔検出
- `face_landmark_68_tiny_model-*` — 68点ランドマーク（検出時のワイヤフレーム描画）
- `face_expression_model-*` — 表情認識

URI は `MODEL_URL = "/models"`。

---

## 2. フロントエンド

### 2.1 検出ループ

`packages/frontend/src/faceApi/index.ts`

- `DETECT_INTERVAL_MS = 350ms` の疑似ループ
- 映像が準備できていれば毎周期、次の推論を実行

```ts
faceapi
  .detectAllFaces(video, new faceapi.TinyFaceDetectorOptions())
  .withFaceLandmarks(true)
  .withFaceExpressions();
```

- FACEDETECT 有効時、顔を1件以上検出した周期に68点ランドマークのワイヤフレーム（線+点）をオーバーレイ canvas へ描画する（`faceapi.draw.drawFaceLandmarks`、水色の線・マゼンタの点）
- 顔を検出しない周期は canvas をクリアしてワイヤフレームを消す
- 顔の向き・正面度によるフィルタは行わない
- 推論・描画が失敗してもループは止めず、次周期で再試行する
- 推論が完了した各周期で `faceDetectStatusFromClient` `{ detected }` を送信（`detected` はその周期で顔を1件以上検出したか）
  - 動画未準備や推論例外の周期は送信しない（失敗回数に数えない）

### 2.2 トラッキング

`packages/frontend/src/faceApi/tracking.ts`

```ts
type TrackedFace = {
  trackId: number;
  box: { x: number; y: number; width: number; height: number };
  firstSeenAt: number;
  lastSeenAt: number;
  confirmed: boolean;
  emitted: boolean;
  expression: string;
  score: number;
};
```

- 前フレームのトラックとIoUまたは中心距離でマッチング
- 新規トラックは `FACE_CONFIRM_MS = 200ms` 以上継続したら確定
- 新しい確定トラックを通知する
- 代表顔（面積最大）の表情が前回通知時の表情から変わった場合も再通知する
- 代表顔以外の顔の表情変化だけでは再通知しない
- 同じ表情のままの周期は通知しない
- 通知間隔（`EMIT_INTERVAL_MS = 1000ms`）内の表情変化はまとめ、次回通知時は最新の表情だけを送る
- `TRACK_LOST_MS = 500ms` 以上検出されなければトラックを破棄
- 破棄後に再登場した顔は新しいトラックとして再通知
- 最大 `MAX_TRACKED_FACES = 8` 顔。超過時は面積・スコア順で上位8件

トラッキングは見た目の位置による簡易追跡であり、個人識別ではない。

### 2.3 通知

- 新しい顔が確定したとき、または代表顔（面積最大）の表情が前回通知時から変化したとき送信
- 現在の確定トラックを1つの `faces` 配列にまとめる
- `EMIT_INTERVAL_MS = 1000ms` の間隔でバッチ化
- 送信待ちの顔は次の送信に含める
- 代表顔（面積最大）のフィールドを旧形式互換用にトップレベルへ複製
- 元の表情のコマンドは表情変化時に停止せず、新しい表情のコマンドを追加する
- 顔認識が外れたとき（2回連続で未検出）は、顔認識由来の所有コマンド・サイン波・ストリームをまとめて停止する

### 2.4 ペイロード

```json
{
  "type": "faceDetectFromClient",
  "data": {
    "faces": [
      {
        "trackId": 1,
        "x": 120,
        "y": 80,
        "width": 100,
        "height": 120,
        "expression": "neutral",
        "score": 0.92
      },
      {
        "trackId": 2,
        "x": 420,
        "y": 90,
        "width": 90,
        "height": 110,
        "expression": "happy",
        "score": 0.78
      }
    ],
    "timestamp": 1760000000000,
    "x": 120,
    "y": 80,
    "width": 100,
    "height": 120,
    "expression": "neutral"
  }
}
```

- `faces` がない旧形式（`x` / `width` / `height` / `expression`）も受け付ける
- 新形式では `faces` が優先される
- `expression` が取得できない場合は `"unknown"` を送る

### 2.5 廃止した表示

以下は顔検出から削除した。

- 非正面時の白黒点滅
- 検出時のスナップショット表示
- `faceDetectBlockFromServer` による検出ブロック

---

## 3. バックエンド

### 3.1 入力検証

`packages/backend/src/socket/validateMessage.ts`

- `faces` 配列がある場合
  - 最大 `MAX_FACE_DETECT_FACES = 8`
  - 各顔の `x` / `y` / `width` / `height` / `expression` を検証
  - `trackId` / `score` は任意
- `faces` がない場合
  - 旧形式の `x` / `width` / `height` / `expression` を検証
- 不正な顔が1件でもあればメッセージ全体を拒否

### 3.2 受信処理

`packages/backend/src/socket/wsServer.ts`

1. `isFaceDetectData` で検証
2. `countersRedis.increment("faceDetect")` でカウンタ加算（1メッセージ1回）
3. 顔数と内容をログ出力
4. 顔認識ON時に `broadcastFaceDetectStreams()` で全端末へ各ストリームの1バッファを `faceDetectStreamBufferFromServer` で送信（受信側は保存のみ）
   - 対象は `streamList` のうち `CHAT` と `*_MASKED` を除く全ストリーム（`PLAYBACK` / `TIMELAPSE` / `EMPTY` / アップロード追加分など）
   - 各ストリームは保存済みバッファから1件取得し、未保存なら空バッファで補完。`sampleRate` / `glitch` / `filter` も付与
5. 代表顔の表情で `branchFaceExpression(expression, id)` を実行
   - 代表顔は `faces` がある場合は `faces[0]`（面積最大）、旧形式（`faces` なし）はトップレベルの `expression`
   - `neutral`: 検出端末で 200〜20000Hz のランダムなサイン波を再生（`execSinewave`）
   - `disgusted`: 検出端末で `WHITENOISE` コマンドを実行
   - `sad`: 検出端末で `FEEDBACK` コマンドを実行
   - `angry`: 検出端末で `CLICK` コマンドを実行
   - `happy`: 検出端末へ `playFaceDetectChatFromServer` を送信し、フロントエンドの `faceDetectChatBuffer`（顔検出中に `chatWorklet` が保持する最新1バッファ）を `streamPlay("CHAT", ...)` で音声+映像再生。同じタイミングで `receiveEnter("CHAT", targetId, [targetId])` により通常の `CHAT` コマンドも宛先を検出端末のみに限定して実行
   - `fearful` / `surprised`: `getFaceDetectStreamSources()` から1件をランダム選択し、検出端末へ `{ source }` 付きで `playFaceDetectStreamFromServer` を送信。フロントエンドは `faceDetectStreamBuffers`（顔認識ON時に届いて保存した各ストリームの音声・画像バッファ）から該当 `source` を `streamPlay("STREAM", ...)` で音声+映像再生。同時に `receiveEnter(source, targetId)` で通常のストリームコマンドも開始（宛先は通常コマンドと同じ `streamState.target[source]` / ランダム選択）
   - 未知の値: 何もしない
   - 未登録の端末IDでは何もしない

`emitClientSettings()` で対象端末の `facedetection` が true のときも `broadcastFaceDetectStreams()` を実行する（接続時・`FACEDETECT` でONにした時）。`faceDetectFromClient` 受信時も表情分岐の前に同送信を行う。

`ALL FACEDETECT` は `clientState.client` の全端末を一括で開始 / 停止する（トグルではない）。

- 引数なし・`ON`・`TRUE`: 全端末を `facedetection = true` にし、失敗回数をリセットして各端末へ `clientSettingsFromServer` を送る。全端末分を送った後に `broadcastFaceDetectStreams()` を1回だけ実行する。
- `OFF`・`FALSE`: 全端末を `facedetection = false` にし、各端末の顔認識由来リソースを `cleanupFaceDetectResources` で停止・掃除してから `clientSettingsFromServer` を送る。バッファ送信は行わない。
- それ以外の引数は `FACEDETECT: invalid argument <arg>` を入力元へ表示して何もしない。
- 対象端末が無い場合は何もしない。

### 3.3 顔認識失敗時の停止（所有権管理）

`packages/backend/src/scenario/faceDetectOwnership.ts`

- フロントから `faceDetectStatusFromClient` `{ detected: boolean }` を受信
- `detected: true`: その端末の連続失敗回数を 0 にリセット（`faceDetectFromClient` 受信時もリセット）
- `detected: false`: 回数を加算し、2回連続で失敗した時点でその端末の顔認識由来リソースだけを停止
- 対象ソースが無い・3回目以降の失敗は no-op（所有リソースは停止時にクリア）
- 失敗判定は 1 周期で検出顔 0 件（`resized.length === 0`）
- `FACEDETECT` OFF 時は `cleanupFaceDetectResources(id)` で失敗回数を待たずに停止・掃除する。WebSocket 切断時は掃除しない
- 顔認識由来の自動停止（2回連続失敗・`FACEDETECT` OFF の cleanup）で送る `cmdFromServer` には `silent: true` を付ける。フロントエンドは音声停止・状態変更のみ行い、`STOP ...` の画面表示と読み上げを出さず、表示テキストを消去する。手動操作による停止表示・読み上げは従来どおり

#### 所有権の登録
顔認識の表情分岐は、既存のコマンド・ストリームが未実行のときだけ開始して所有権を登録する。既にユーザー操作で有効なものは上書き・トグルせず、所有もしない。

| リソース | 顔認識側の開始条件 | 停止方法 |
|---|---|---|
| `neutral` のサイン波 | `currentState.sinewave[targetId]` が未設定のときだけ開始し、周波数を所有記録 | 対象端末IDのサイン波を削除し、`SINEWAVE` の `flag:false`・`silent:true` を送信 |
| `WHITENOISE` / `FEEDBACK` | 対象端末IDが `currentState.cmd[cmd]` に無いときだけ開始 | `currentState.cmd[cmd]` から対象端末IDだけ除去し、`flag:false`・`fade: OUT`・`silent:true` を送信 |
| `happy` の `CHAT` | `currentState.stream.CHAT` が false のときだけ開始し、宛先は検出端末のみ（`receiveEnter("CHAT", targetId, [targetId])`） | `currentState.stream.CHAT = false`（CHAT専用。既存 `stopStream("CHAT")` は全停止になるため使わない） |
| `fearful` / `surprised` のストリーム | `currentState.stream[source]` が false のときだけ開始。別の顔認識が開始済み（所有権あり）なら所有者に追加 | 所有者が最後の1端末になったら `currentState.stream[source] = false`、`clearLoop(source)`、`PLAYBACK` は `clearPlaybackFilter()` |
| `CLICK` / ローカル1チャンク再生 | 一回限りで永続状態なし | 停止対象外 |

- ストリームは複数端末の顔認識が同時に所有でき、所有者が残る場合は停止しない。
- `SINEWAVE` は所有時の周波数と現在値が一致する場合だけ停止する。
- 既存の通常コマンド操作（`execCmd` / `execSinewave` / `chatPreparation` / `execStream` / `stopStream` など）は、そのリソースの顔認識所有権を解除する。停止後にユーザーが再開したものを後続の失敗で止めないため。`execStream` のうち次チャンク要求（`streamReqFromClient`）による継続呼び出しは開始操作ではないため解除しない。
- `execStop` の全体停止（通常の `STOP` など）は全所有権を解除する。部分停止（self 端末の Escape、`group` / `client` 指定の STOP）では、停止した端末のコマンド・サイン波の所有権だけを解除し、全停止されるストリームの所有権は全解除する。
- ストリーム停止は既存のストリーム停止と同じく次チャンク要求から止まる（再生中の1チャンクは最後まで鳴る）。

顔検出をトリガーにしたシナリオ・録画・M5制御は行わない。

---

## 4. 制限・注意

- `TinyFaceDetector` が横顔を検出できるかはモデル依存で、保証されない。
  正面ゲートは外したが、検出器の閾値・モデルは変更していない。
- 横顔・低画質では表情の確信度が下がる。
- トラッキングはIoU/中心距離による簡易追跡のため、
  顔の交差や激しい移動でIDが入れ替わることがある。
- 複数顔で最大8件を超えた場合、面積・スコアの上位8件だけを通知する。
- `WHITENOISE` / `FEEDBACK` / `SINEWAVE` / `CHAT` / ストリームは、顔認識時点で既に有効な場合は上書き・トグルせず何もしない（独立して開始されたものを尊重する）。顔認識で新たに開始したものだけが所有権を持ち、2回連続失敗または `FACEDETECT` OFF で停止する。
- 外部操作（通常のコマンド入力・STOP・`FACEDETECT` OFF 以外の停止操作）で所有権は解除される。`execStop` は全所有権を解除する。WebSocket 切断時は所有リソースを停止しない。
- `CLICK` と happy / fearful / surprised のローカル1チャンク再生は一回限りで永続状態がないため、失敗時の停止対象外。
- `happy` の再生は検出端末のフロントエンドが `chatWorklet` で保持している最新1バッファを使う。顔検出中は送信フラグに関係なく更新され続け、バッファが無い場合は何もしない。再検出時はその時点の最新バッファを再生し、再生後もバッファはクリアしない。
- 表情が連続的に変化した場合、代表顔の表情変化ごとに `faceDetectFromClient` が再送され、`branchFaceExpression` が複数回呼ばれる。既に動作中の同じ表情のコマンドは再実行・再追加せず、別の表情のコマンドは元のコマンドを停止せずに追加・所有する。所有リソースは、顔認識が外れたとき（`faceDetectStatusFromClient` の `detected:false` が2回連続）または `FACEDETECT` OFF でまとめて停止する。
- `happy` で同時に実行する通常の `CHAT` は、画面から `CHAT` コマンドを入力した場合と同じ処理を通るが、`receiveEnter("CHAT", targetId, [targetId])` により宛先は検出端末のみに限定される。既に `currentState.stream.CHAT` が true の場合は実行も所有もしない。
- 顔認識ON時に送る各ストリームのバッファは端末側の `faceDetectStreamBuffers` にストリーム種別ごと1件だけ上書き保存する。この受信時点では再生・次バッファ要求は行わない。`PLAYBACK` 等のバッファが未保存の場合は空バッファ（音声は `genEmptyBuff`）を送る。
- `fearful` / `surprised` のランダム選択はバックエンドの `getFaceDetectStreamSources()` で行い、選んだ `source` を `playFaceDetectStreamFromServer` の `{ source }` として検出端末へ送る。開始するストリームも同じ `source` を `receiveEnter(source, targetId)` に渡す。対象ソースが無い場合は何もしない。
- フロントエンドは指定された `source` の保存バッファが無い場合は何も再生しない（ストリーム開始自体はバックエンドで実行される）。再生後も保存バッファはクリアしない（次回検出時は再びランダム選択）。
- 顔検出の自動テストはトラッキングの純粋関数のみ。
  実画像での横顔・複数顔の検出率は手動確認が必要。

---

## 5. 関連ファイル

### フロントエンド

- `packages/frontend/src/faceApi/index.ts` — 検出ループ・ランドマーク取得とワイヤフレーム描画・通知・`faceDetectStatusFromClient` 送信
- `packages/frontend/src/faceApi/tracking.ts` — トラッキング・ペイロード生成
- `packages/frontend/src/audioWorklet/chatWorklet.ts` — 顔検出中の最新 chat バッファ保持
- `packages/frontend/src/state/stream/faceDetectStreamBuffers.ts` — 顔認識ON時に届く各ストリームの1バッファ保存先
- `packages/frontend/src/stream/play/playFaceDetectBuffer.ts` — 保持バッファのローカル再生
- `packages/frontend/src/stream/play/playFaceDetectStreamBuffer.ts` — 保存済みストリームバッファのランダム再生
- `packages/frontend/src/socket.ts` — `clientSettingsFromServer` による起動/停止・`playFaceDetectChatFromServer` / `playFaceDetectStreamFromServer` / `faceDetectStreamBufferFromServer` 受信
- `packages/frontend/public/models/` — face-api.js モデル

### バックエンド

- `packages/backend/src/socket/validateMessage.ts` — `faces` 配列/旧形式の検証
- `packages/backend/src/socket/wsServer.ts` — `faceDetectFromClient` 受信
- `packages/backend/src/stream/faceDetectStreams.ts` — 顔認識ON時に全端末へ各ストリームの1バッファ送信
- `packages/backend/src/socket/ioEmit.ts` — `faceDetectStreamBufferEmit` / `playFaceDetectChatEmit` / `playFaceDetectStreamEmit`
- `packages/backend/src/cmd/faceDetectCommand.ts` — `FACEDETECT` / `ALL FACEDETECT` の状態更新と通知
- `packages/backend/src/clientSetting/clientSettingsEmit.ts` — facedetection ON 時のバッファ送信開始
- `packages/backend/src/clientSetting/connectFromClient.ts` — 接続時の `facedetection`
- `packages/backend/src/scenario/faceExpressionBranch.ts` — 表情分岐と検出端末へのコマンド実行
- `packages/backend/src/scenario/faceDetectOwnership.ts` — 所有権管理・連続失敗判定・所有リソース停止
- `packages/backend/static/models/` — face-api.js モデル

### テスト

- `packages/frontend/test/faceApi/tracking.test.ts`
- `packages/backend/test/socket/validateMessage.test.ts`
- `packages/backend/test/scenario/faceExpressionBranch.test.ts`
- `packages/backend/test/stream/faceDetectStreams.test.ts`
- `packages/backend/test/clientSetting/clientSettingsEmit/emitClientSettings.test.ts`
- `packages/backend/test/socket/ioEmit/faceDetectStreamBufferEmit.test.ts`
- `packages/backend/test/socket/ioEmit/playFaceDetectChatEmit.test.ts`
- `packages/backend/test/socket/ioEmit/playFaceDetectStreamEmit.test.ts`
- `packages/backend/test/scenario/faceDetectOwnership.test.ts`
- `packages/backend/test/cmd/faceDetectCommand.test.ts`
- `packages/frontend/test/socket/socketHandler.test.ts`
- `packages/frontend/test/stream/play/playFaceDetectBuffer.test.ts`
- `packages/frontend/test/stream/play/playFaceDetectStreamBuffer.test.ts`
