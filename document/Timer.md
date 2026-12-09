# Timer / タイマー仕様まとめ

本ドキュメントは chat_itsuki におけるすべての時間制御（タイマー・タイムアウト・インターバル・周期スケジュール・経過時間判定）の挙動を網羅的にまとめたもの。各項目について **目的 / 値 / 場所 / 起動契機 / 発火時の動作・解除条件** を記載する。

モノレポ構成:
- フロントエンド: `packages/frontend/src/`（TypeScript / ブラウザ）
- バックエンド: `packages/backend/src/`（TypeScript / Node.js）

> 注: 行番号は調査時点のもの。実装変更で多少ずれる可能性があるため、参照時はシンボル名で確認すること。

---

## 1. バックエンド — 周期スケジューラ系

> 注: ナイトモード（`nightMode/`）は 1.2 で扱う。旧・クワイエットスケジューラ
> （`scenario/nightSchedule.ts`）は現行チェックアウトに実装が存在しないため扱わない。

### 1.1 シナリオ周期実行（scenarioItsuki）
- **ファイル**: `backend/src/scenario/scenarioItsuki.ts`
- **インターバル**: 1,500,000ms（**25分**、`INTERVAL = 25` 分）
- **動作**:
  - 起動時に即 `runOnce()`、以降 25 分ごとに繰り返し。
  - `runOnce()`: `loadScenario("scenario")` → `execScenario()`。
  - `loadYesterdayPlayback()` の import・呼び出しと `itsukiState.faceDetect.yesterdayLoaded` の更新は現在コメントアウトされている（yesterday 復元は自動実行されない）。
  - エラーが出てもタイマーは止めず継続。
- **多重起動防止**: `itsukiTimer !== null` ならスキップ。
- **状態取得/停止**: `isScenarioItsukiActive()` / `stopScenarioItsuki()`。

### 1.2 ナイトモード自動スケジューラ
- **ファイル**: `backend/src/nightMode/nightModeSchedule.ts`
- **インターバル**: 60,000ms（1分）
- **ON ウィンドウ**: 19:00〜翌11:00（`isNightWindow()`）
- **動作**:
  - 毎分 `tickNightModeSchedule(new Date())` を実行。
  - 夜間ウィンドウに「入った」境界で `enableNightMode()`、ウィンドウから「出た」境界で `disableNightMode()` を**1回だけ**発火（`scheduledNightOn` フラグで境界検出）。
  - 月曜（`getDay() === 1`）は境界を発火せず状態を据え置く。日曜19:00の ON は月曜中維持され、火曜11:00に初めて OFF になる。
  - 起動時にすでに夜間ウィンドウ内（または月曜）なら即 `enableNightMode()`。
- **起動/停止**: `startNightModeSchedule()` / `stopNightModeSchedule()`（後者で `clearInterval`）。`app.ts` の起動時に `startNightModeSchedule()` を呼ぶ。
- **詳細**: [nightMode.md](./nightMode.md)

---

## 2. バックエンド — シナリオ / 顔検出のタイマー

### 2.1 シナリオステップ実行（execScenario）
- **ファイル**: `backend/src/scenario/execScenario.ts`
- **値**: シナリオ各ステップの時刻（相対 `HH:MM:SS` / `MM:SS` をパースした ms、または絶対時刻との差分）
- **動作**: 各ステップに対し `setTimeout()` を張り、到来時に `receiveEnter(cmd, "scenario")` を実行。複数ステップ分の `setTimeout` がキューされる。

### 2.2 顔検出シナリオ
- `faceDetectScenario` のステップ遅延・スナップショット協調遅延・顔検出ブロック時間の算出は削除済み。
- 現在は30チャンク録画要求を全表情で行い、認識時はストリームを停止しない（停止は検出停止の5秒後）。`neutral` / `surprised` と `sad` / `angry` / `fearful` / `disgusted` のときは CHAT と PLAYBACK を即時開始する。負の4表情は GLITCH.CHAT を有効化し、停止時に解除する。`surprised` は CHAT / PLAYBACK の randomrate も停止まで有効化する（事前に有効な場合は維持）。`neutral` / `surprised` / `happy` は既存の GLITCH.CHAT を解除する。`happy` は WebRTC 通話と CHAT を同時に開始する。
- 実行中は検出ループごとの成功／失敗通知を受け取り、成功で連続失敗回数をリセットする。失敗が2回連続するか、成功通知が `SILENCE_TIMEOUT_MS = 10秒` 途絶すると「検出停止」と判定し、`STOP_DELAY_MS = 5秒` 後に `execStop("all")`・WebRTC 通話終了・このシナリオが有効化した GLITCH.CHAT / CHAT・PLAYBACK randomrate の解除を行う。5秒待機中の再検出でも停止はキャンセルしない。
- CHAT 開始時から3秒後（`START_CHAT_DELAY_MS = 3000`）に CHAT の宛先を全クライアントへ広げる `setTimeout` がある。停止待ち・停止済み・次シナリオ開始済みの場合は何もしない。

---

## 3. バックエンド — タイマー / スケジュールコマンド

### 3.1 タイマーコマンド（絶対時刻実行）
- **ファイル**: `backend/src/stream/timerCmd.ts`
- **書式**: `HH:MM:SS CMD` または `HH:MM CMD`
- **値**: `Date.parse(today + "T" + 時刻 + "+09:00") - now`（JST 基準）
- **動作**:
  - 送信時に `CMD SCHEDULED <ms>ms LATER` を `stringsFromServer` で表示。
  - `timerVal > 0` のときのみ `setTimeout`。発火時、現存クライアントの index からランダムに対象を選び:
    - `currentState.cmd` / `currentState.stream` に該当があれば `receiveEnter(cmd, targetId)`
    - `STOP`（引数2個）なら `stopEmit("", "ALL", "all")`
    - それ以外は `stringsFromServer { strings: cmd, timeout: false }`

### 3.2 スケジュールコマンド（絶対 / 相対）
- **ファイル**: `backend/src/schedule/splitTimerCmd.ts`
- **書式**: `HH:MM:SS cmd` / `MM:SS cmd`
- **値・分岐**:
  - 絶対時刻差 `timerVal` が **0 < timerVal < 10,800,000ms（3時間）** のとき → その差分で `setTimeout` → `execSchedule(cmd)`。
  - それ以外（範囲外/過去）は**相対時刻**として解釈:
    - 2要素: `(MM*60 + SS) * 1000`
    - 3要素: `(HH*3600 + MM*60 + SS) * 1000`
    - その ms で `setTimeout` → `execSchedule(cmd)`。

---

## 4. バックエンド — ストリーム / 録音 / グリッド量子化

### 4.1 録音チャンク数（サーバ側）
- **ファイル**: `backend/src/stream/recordEmit.ts`
- **値**: 30 チャンク（`RECORD_CHUNK_COUNT`）
- **動作**: `recordEmit()` / `recordAsOtherEmit()` で `currentState.RECORD = true`、`recordReqFromServer { chunkCount: 30 }` を emit。クライアントは録画チャンクを 30 個送信した時点で録画を止め、サーバ側も同じ数の受信で `RECORD = false` に戻す（時間ベースのタイマーは使わない）。
- **詳細**: [recordEmit.md](./recordEmit.md)

### 4.2 BPM タップ検出ウィンドウ
- **ファイル**: `backend/src/cmd/metronomeBpmSet.ts`
- **値**: 10,000ms
- **動作**: タップ時刻を `metronomeArr` に蓄積。10秒以内に規定回数のタップが揃わなければ配列リセット。揃えばタップ間隔から BPM 算出。

### 4.3 グリッド遅延値の算出
- **ファイル**: `backend/src/stream/gridTimeoutVal.ts`
- **値**: `(Math.random() * 16 * millisecondsPerBeat(bpm)) / 4`（ビート長の 0〜4倍のランダムジッター）
- **用途**: 後述の stream/chat 遅延に渡す遅延量（タイマー本体ではなく値の計算）。

### 4.4 グリッドベースのストリーム遅延
- **ファイル**: `backend/src/stream/streamEmit.ts`
- **値**: `gridTimeoutVal()` の結果
- **動作**: `gridFlag` 有効時、`setTimeout` で `ioEmitStreamFromServer()` を次グリッドビートまで遅延。発火前に `currentState.stream[source]` の存在を確認。

### 4.5 グリッドベースのチャット遅延
- **ファイル**: `backend/src/stream/chatReceive.ts`
- **値**: `gridTimeoutVal("CHAT", targetId)` の結果
- **動作**: CHAT チャンネルに対し 4.4 と同様のグリッド量子化遅延。

---

## 5. バックエンド — その他

### 5.1 debounce ヘルパ
- **ファイル**: `backend/src/redis/stateRedis.ts`
- **値**: 引数 `ms`（呼び出し側指定）
- **動作**: 呼ぶたびに前回 `clearTimeout` → 新規 `setTimeout`。最後の呼び出しから `ms` 経過後に1回実行。主に Redis への状態保存のデバウンスに使用。

### 5.2 M5Stack 通信タイムアウト
- **ファイル**: `backend/src/rotate/m5Access.ts`
- **値**: 5,000ms（`M5_FETCH_TIMEOUT_MS`）
- **動作**: `m5Fetch()` ごとに `AbortController` + `setTimeout` で5秒応答なしなら `abort()`。`finally` でタイマー解除。

### 5.3 Mongo 挿入バッチ遅延
- **ファイル**: `backend/src/mongoAccess/insertStream.ts`
- **値**: 1,000ms（バッファ1件ごと）
- **動作**: Redis バッファを順に取り出し、各挿入を1秒間隔で実行（DB 過負荷防止）。

---

## 6. フロントエンド — 接続 / 再接続

### 6.1 WebSocket 再接続バックオフ（SocketFacade）
- **ファイル**: `frontend/src/socket/SocketFacade.ts`
- **値**: 基準 1,000ms × 2^attempt、上限 30,000ms
- **契機**: WebSocket クローズ
- **動作**: `delay = min(1000 * 2^attempt, 30000)` 後に再接続。接続成功で `reconnectAttempt = 0`。`close()` 内で `clearTimeout` 可能。

### 6.2 旧 WebSocket 再接続フォールバック
- **ファイル**: `frontend/src/webSocket/connectWebSocket.ts`
- **値**: 3,000ms
- **動作**: クローズ時に3秒後 `connectWebSocket()` を再帰呼び出し。

---

## 7. フロントエンド — センサーポーリング

### 7.1 加速度センサ / GPS ポーリング
- **ファイル**: `frontend/src/initialize.ts`（Snowleopard 版: `initializeSnowleopard.ts`）
- **値**: 500ms インターバル
- **契機**: `sensorState.isMobile || flagState.counterbalanceFlag`
- **動作**: 加速度(x,y,z)と GPS を500msごとに取得。RMS 計算（カウンターバランス）、GPS ベースの周波数オシレータ（20〜440Hz）を算出し `sensorState` に格納。`sensorState.sensorTimeIntervalId` で `clearInterval` 可能。

### 7.2 加速度センサ初期化タイムアウト
- **ファイル**: `frontend/src/sensor/index.ts`
- **値**: 5,000ms
- **動作**: `getAcceleration()` 呼び出しから5秒以内に `devicemotion` が来なければ Promise を reject。

---

## 8. フロントエンド — メトロノーム / 量子化

### 8.1 メトロノーム・クリック
- **ファイル**: `frontend/src/webaudio/sound/metronome.ts`
- **値**: 可変 `latency`（ビートあたり ms）
- **動作**: `setInterval` で `latency` ごとにクリック音。flag 変化で旧 interval を `clearInterval` し再生成、`flag=false` で停止。

### 8.2 量子化グリッド tick
- **ファイル**: `frontend/src/quantize/quantizeFromServer.ts`
- **値**: `bar`（BPM から算出した1小節 ms）
- **動作**: 自己再スケジュール型の `setTimeout`（`scheduleQuantizeTick` → `quantizeTick`）で `bar` ごとに `streamFlagState`/`streamChunk` を確認し `quantizePlay()`。`quantizeState.interval` で管理。BPM 変化時（`reset=true`）は経過時間を差し引いて位相を保ったまま再アーム。QUANTIZE ON 直後の初回チャンクは `playPendingQuantizeChunk` が即再生（1小節の無音回避）。

### 8.3 量子化ビート遅延
- **ファイル**: `frontend/src/quantize/quantizePlay.ts`
- **値**: ビート i ごとに `(quantizeState.bar / beat) * i`
- **動作**: 各ビート（1〜64）を小節内オフセットで `setTimeout` 再生。未指定ならビート数をランダム化。全ビート予約後にストリーム要求を emit。

---

## 9. フロントエンド — 顔検出

### 9.1 顔検出ループ
- **ファイル**: `frontend/src/faceApi/index.ts`
- **値**: 300ms（`DETECT_INTERVAL_MS`。実際の周期は推論・描画時間 + 300ms）
- **動作**: `detectAllFaces()` を実行し、正面 200ms 継続で認識成立。最大確率の表情ラベルを付けて `faceDetectFromClient` を emit する。現在フロント側の表情 `switch` はコメントアウトされており全表情で送信し、バックエンドが `neutral` のときだけシナリオを実行する。`faceDetectBlockedUntil` の期間中は推論・emit を抑止するが、`faceDetectBlockFromServer` は現在送信されないため通常は発動しない。

### 9.2 スナップショット表示
- **ファイル**: `frontend/src/faceApi/index.ts`
- **値**: 1,000ms（`SNAPSHOT_DURATION_MS`）
- **動作**: 認識成立時に現フレームをキャンバスに表示し、1秒後に非表示。前タイマーは解除してから再スケジュール。`showCapturedFrame()` の呼び出しは現在コメントアウトされている。

### 9.3 顔検出ブロックウィンドウ
- **ファイル**: `frontend/src/faceApi/index.ts`
- **値**: `faceDetectBlockFromServer` の `durationMs`
- **動作**: `faceDetectBlockedUntil = Date.now() + durationMs` を設定し、その期間は検出・emit を抑止する。`setTimeout` ではなく `Date.now()` 比較。サーバー側の送信実装は削除済みのため、通常は発動しない。

---

## 10. フロントエンド — タイムラプス / 録音 / ストリーム

### 10.1 タイムラプス定期記録（廃止）
- **ファイル**: `frontend/src/initialize.ts`（Snowleopard 版: `initializeSnowleopard.ts`）
- **動作**: TIMELAPSE は新規記録しない。以前の 60 秒間隔でフラグを立てる処理は削除済み。既存バッファの再生のみサポートする。

### 10.2 タイムラプス GET モード（廃止）
- **ファイル**: `frontend/src/socket.ts`
- **動作**: サーバから `timelapseFromServer { cmd: "GET" }` を受けても、記録用フラグは立てない。

### 10.3 録音チャンク数（クライアント側）
- **ファイル**: `frontend/src/stream/socketFromServer/recordReqFromServer.ts`
- **値**: サーバ指定 `recordReq.chunkCount`（通常 30）
- **動作**: `flag[source] = true`（録音開始）。録画チャンクを送信するたびに `recordChunkSent()` で残数を減らし、0 になった時点で false（停止）。

### 10.4 ストリーム再生レイテンシ遅延
- **ファイル**: `frontend/src/stream/play/streamPlay.ts`
- **値**: `(stream.bufferSize / stream.sampleRate) * 1000` ms
- **契機**: `recLatency` フラグ有効時
- **動作**: 即再生後、バッファ長分待って次チャンクの `streamReqFromClient` を emit。

---

## 11. フロントエンド — テキスト表示 / 時計 / フリッカー / コマンド

### 11.1 テキスト自動消去
- **ファイル**: `frontend/src/canvasEvent/textEvent.ts`
- **値**: 500ms（既定）または指定 `timeoutDuration`
- **動作**: `textPrint(..., timeout: true)` で描画後、遅延後に `eraseText()`。

### 11.2 黒白フリッカー
- **ファイル**: `frontend/src/canvasEvent/flickering.ts`
- **値**: 500ms/回、合計 3,000ms
- **動作**: 500msごとに `isBlack` トグルで再描画。3秒経過で停止（再帰 `setTimeout`）。

### 11.3 時計モード
- **ファイル**: `frontend/src/clientMode/clockMode.ts`
- **値**: 引数 `latency`
- **動作**: `setInterval` で現在時刻を `textPrint`。`clockModeId` で解除。

### 11.4 wholeCmd 継続時間タイムアウト
- **ファイル**: `frontend/src/cmd/wholeCmd.ts`
- **値**: `option.duration`
- **動作**: sinewave/stream/other を `duration` ms 実行後に停止し、stream は `wholeReqFromClient` を emit。

---

## 12. 定数一覧（抜粋）

| 定数 / 値 | 値 | ファイル | 用途 |
|---|---|---|---|
| `INTERVAL_MS` | 1,500,000ms(25分) | scenarioItsuki.ts | シナリオ周期 |
| ナイトモード判定 | 60,000ms | nightModeSchedule.ts | 19:00 ON / 11:00 OFF（月曜を除く） |
| `STOP_DELAY_MS` | 5,000ms | faceDetectScenario.ts | 検出停止判定から全停止までの猶予 |
| `SILENCE_TIMEOUT_MS` | 10,000ms | faceDetectScenario.ts | 検出通知が途絶えた場合の停止判定 |
| `FACE_DETECT_MIN_INTERVAL_MS` | 250ms | faceDetectGuard.ts | 検出成功／失敗通知のレート制限 |
| 絶対時刻上限 | 10,800,000ms(3時間) | splitTimerCmd.ts | スケジュール絶対/相対分岐 |
| 再接続基準/上限 | 1,000 / 30,000ms | SocketFacade.ts | 指数バックオフ（現行） |
| `RECORD_CHUNK_COUNT` | 30チャンク | recordEmit.ts | 録画終了チャンク数 |
| BPMタップ窓 | 10,000ms | metronomeBpmSet.ts | タップ検出 |
| `M5_FETCH_TIMEOUT_MS` | 5,000ms | m5Access.ts | M5 HTTP |
| Mongo挿入間隔 | 1,000ms | insertStream.ts | DB レート制限 |
| センサポーリング | 500ms | initialize.ts | 加速度/GPS |
| センサ初期化TO | 5,000ms | sensor/index.ts | devicemotion 待ち |
| タイムラプス記録 | - | initialize.ts | 廃止（新規記録しない） |
| タイムラプスGET | - | socket.ts | 廃止（no-op） |
| 顔検出ループ | 300ms | faceApi/index.ts | フレーム間隔 |
| フラッシュ点滅 | 500ms | faceApi/index.ts | 非正面1Hz |
| `SNAPSHOT_DURATION_MS` | 1,000ms | faceApi/index.ts | スナップ表示 |
| テキスト消去 | 500ms | textEvent.ts | 自動消去 |
| フリッカー | 500ms×6(計3秒) | flickering.ts | 黒白点滅 |

---

## 13. 設計パターンの要点

1. **指数バックオフ**: WebSocket（フロント）は基準1秒×2^attempt・上限30秒。
2. **時刻予約**: `src/schedule/` が `HH:MM(:SS)` 指定やログ JSON からの予約実行を担当する。
3. **周期実行**: シナリオ25分、センサ500ms、顔検出300ms など階層的な周期。
4. **グリッド/量子化**: 音楽系遅延はすべて BPM 由来またはグリッド整列（ヒューマナイズのためのランダムジッター含む）。
5. **フロント/バック協調**: スナップショット表示(1秒)などを socket イベントで同期。顔検出ブロックの通知は削除済み。
6. **レート制限**: 録画要求リトライ、Mongo挿入間隔。
7. **リトライと上限**: WebSocket 再接続や録画要求など、再試行には上限・諦め条件を設ける。
8. **タイムアウト保険**: サーバ側録音タイムアウト(10秒)で、クライアント側の不達時に録画状態が残り続けるのを防ぐ。
