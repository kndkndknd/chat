# chat_dev

Node.js + WebSocket + Web Audio API で、接続したクライアント（ブラウザ）に音・映像を出す作品向けサーバです。
キーボードから入力したコマンドをサーバが解釈し、対象クライアントにコマンド／音声／映像バッファを配信します。

## リポジトリ構成

pnpm workspace（`packages/*`）です。

| パス | 内容 |
| --- | --- |
| `packages/backend` | HTTPS サーバ + WebSocket（`ws`）+ Redis 永続 state。エントリは `src/app.ts`。 |
| `packages/frontend` | Vite アプリ。ビルド成果物は `packages/backend/static` に出力され、backend が配信する。 |
| `types/` | backend / frontend 共有の `.d.ts`。相対 import（例: backend から `../../../../types`）で参照する。 |
| `crate/`, `packages/frontend/crate/` | wasm-bindgen の Rust クレート（`simulate` / `tuner`）。ビルドは手動（wasm-pack は package script に無い）。生成 glue `packages/frontend/src/wasm/simulate.js` は追跡対象。 |
| `document/` | 設計・検証ドキュメント（`redis.md`, `WebSocket.md`, `voice.md`, `videoBuffer.md`, `recordEmit.md`, `faceDetect.md`, `webRtcCall.md`, `gainController.md`, `tile.md`, `Timer.md`, `snowleopard.md`, `splitRandomRate.md`, `generateScenario.md`, `review.md`, `backend_test.md`, `frontend_test.md`, `frontend/quantize.md`）。 |
| `docker/` | Redis / nginx の docker-compose。 |

## 動作環境とセットアップ

### 必須
- Node.js
- pnpm（`mise.toml` に `pnpm = "latest"`）
- Redis（`docker compose -f docker/docker-compose.yml up redis` で起動。既定 `redis://localhost:6379`）
- HTTPS 証明書
  - `packages/backend/src/app.ts` はリポジトリの 1 つ上の `keys/chat/private.key` と `keys/chat/selfsigned.crt` を読み込みます（例: リポジトリが `/Users/knd/chat/chat_dev` なら `/Users/knd/chat/keys/chat/`）。パスフレーズは `chat`。
  - 証明書が無いと起動時に例外で落ちます。

### 環境変数
`.env` はリポジトリ直下から読み込まれます（存在時のみ）。

| 変数 | 既定 | 用途 |
| --- | --- | --- |
| `REDIS_URL` | `redis://localhost:6379` | Redis 接続先（state 永続化・streamBuffer）。 |
| `LOCAL_SERVER_PORT` | `8888` | HTTPS / WebSocket の待受ポート。 |
| `SCENARIO` | 未設定 | 現状は未使用。`app.ts` が `"true"` かどうかを読み取るが、その値はどこからも参照されない。 |
| `DB_HOST` | 未設定 | Postgres 系外部 API（`http://<DB_HOST>:3030/...`）のホスト。 |
| `MONGO_URL` | `mongodb://localhost:27017` | MongoDB 接続先。 |
| `MONGO_DB` | `itsuki` | MongoDB データベース名。 |
| `REMOVE_FACE_ENABLED` | `false` | `true` で `POST /api/face-mask` を有効化。 |
| `REMOVE_FACE_BIN` | 未設定 | `remove-faces` バイナリの絶対パス。有効化時は必須。 |
| `REMOVE_FACE_TIMEOUT_MS` | `60000` | 1画像あたりのSwift処理タイムアウト。 |
| `REMOVE_FACE_CONCURRENCY` | `1` | 同時に起動するSwiftプロセス数。 |

画像モードはmacOS専用です。SwiftとNode.jsを同一Macで動かし、`REMOVE_FACE_BIN` にビルド済みバイナリを指定します。詳細は [document/removeFaceImageMode.md](./document/removeFaceImageMode.md) を参照してください。

```dotenv
REMOVE_FACE_ENABLED=true
REMOVE_FACE_BIN=/Users/knd/removeFace/.build/remove-faces
```

### インストール
```bash
pnpm install
```

## 開発・ビルド・テスト

| 目的 | コマンド |
| --- | --- |
| backend 開発（tsx） | `pnpm -F backend dev` |
| backend 開発（watch） | `pnpm -F backend watch` |
| frontend 開発（vite） | `pnpm -F frontend dev` |
| frontend ビルド（配信用） | `pnpm -F frontend build` → `packages/backend/static` に出力 |
| backend ビルド | `pnpm -F backend build`（`tsc` + JSON アセットを dist へコピー） |
| backend 起動（ビルド後） | `pnpm -F backend start` |
| backend テスト | `pnpm -F backend test` |
| frontend テスト | `pnpm -F frontend test` |
| 単一テスト | `pnpm -F backend exec vitest run test/cmd/charProcess.test.ts` |

- lint スクリプトはありません。型チェックは `pnpm -F backend build`（tsc）で行います。
- 実行構成: `pnpm -F frontend build` の成果物を backend が配信します。backend は同じ HTTPS サーバの `/ws` で WebSocket を提供するため、frontend の `main.ts` は同一ホストの `/ws` に接続します。
- 注意: `vite.config.ts` の dev proxy（`/socket.io` → `ws://localhost:8000`）は旧構成の名残で、現行パス `/ws` と一致しません。vite dev server 経由ではそのままでは backend に接続できません。

## クライアントの接続とモード

ブラウザで `https://<host>:8888/`（または任意パス）を開き、クリック / Enter で初期化するとマイク・カメラを取得して接続します。パス名によって挙動が変わります。

| パスに含まれる文字列 | 挙動 |
| --- | --- |
| `pi` | 特定のマイク（`mics[2]`）を使用。 |
| `nosound` | `\` キーの BASS 発音を抑制。カメラ・マイクを初期化せず、ストリームも送らない制御専用クライアントとして登録。 |
| `noStream` / `nostream` | `clientMode: "noStream"` で接続（ストリームを送らない）。 |
| `left` / `right` | マスターと VOICE 読み上げをステレオ左右に振る。 |
| `counterbalance` | 端末の加速度センサー値を feedbackGain に反映。 |

`html/snowleopard.html` は Safari / WebKit 向けのフォールバック（AudioWorklet の代わりに ScriptProcessor、wasm を使わない）です。

`left` / `right` の VOICE 読み上げは、バックエンドの `/api/voice` が macOS の `say` で生成した WAV を Web Audio の panner 経由で再生します。`say` が使えない環境では従来の speechSynthesis（パンなし）にフォールバックします。詳細は [document/voice.md](./document/voice.md) を参照してください。

## キーボード操作

- 機能コマンドを入力し、Enter で実行します。入力内容は接続クライアントに表示されます。
- `Enter`: コマンド実行。未初期化時はマイク・カメラ取得（`nosound` を除く）。
- `ArrowUp` / `ArrowDown`: 入力履歴の参照。
- `ArrowLeft` / `Backspace`: 1 文字削除。`Tab` / `ArrowRight`: 入力を消去。
- `Escape`: 全停止（STOP 相当）。WebRTC 通話も終了する。GAIN UI表示中はUIも閉じる。
- 通話は `WEBRTC` の再入力、`STOP`、顔認識の検出停止（2回連続失敗の5秒後）などで終了します。
- `\`: BASS のトグル（`nosound` 以外）。
- `GAIN` + Enter: ゲイン UI の表示切替。入力文字列はクリアされます。`MASTER` / `SINEWAVE` / `FEEDBACK` / `WHITENOISE` / `BASS` / `CHAT` / `GLITCH` / `SIMULATE` / `METRONOME` は発音中の音量へ即時反映され、`CLICK` は次回のクリック発音時に反映されます。詳細は [gainController.md](./document/gainController.md) を参照してください。
- 入力が空の状態でスペース: タップで BPM を計測（メトロノーム）。
- `BASSS`: 高音プロパティ付きの BASS。

## コマンド一覧

### 発音・再生（Enter で実行）

| コマンド | 概要 |
| --- | --- |
| `CHAT` | クライアント間で音声・映像をランダムな宛先に送受信して再生。 |
| `FEEDBACK` / `FEED` | 端末のマイク入力をその端末から再生（フィードバック）。 |
| `WHITENOISE` / `NOISE` | ホワイトノイズを再生。 |
| `CLICK` | クリック音を再生。 |
| `BASS` | ベース音を再生。 |
| `SIMULATE` / `SIMS` | マイク入力の音程を模したサイン波を再生（wasm で基本周波数を解析）。 |
| `METRONOME` | BPM 同期のメトロノームを再生。 |
| `(数値)` | 指定 Hz のサイン波を再生（`SINEWAVE` は 20〜20000Hz のランダム）。 |
| `SOLFEGGIO` | ソルフェジオ周波数からランダムに再生。 |
| `UP` / `DOWN` / `SAME`(`KEEP`) | クリック周波数を上げる / 下げる / 維持。 |
| `PREVIOUS` / `PREV` | 直前の再生内容を再実行。 |
| `RECORD` / `REC` | クライアント側で映像・音声を30チャンク録画し、PLAYBACK に保存。詳細は [recordEmit.md](./document/recordEmit.md)。 |
| `PLAYBACK` | 保持した映像・音声を再生。 |
| `VIDEOBUFFER` | 対象端末で 10 秒録画し、バックエンド (Redis) に直近 1 本を保持。 |
| `PLAYVIDEOBUFFER` | 保持した録画を対象端末で再生。 |
| `TIMELAPSE` | 過去に記録した映像・音声を再生。新規の定期記録は行わない。 |
| `EMPTY` | 空バッファを再生（無音の再生枠）。 |
| `STOP` | 全停止（`Escape` も同じ）。WebRTC 通話も終了する。 |

### パラメータ

| コマンド | 概要 |
| --- | --- |
| `PORTAMENT` / `PORT` | サイン波周波数変化を滑らかに（秒指定／単体で 0⇔5 切替）。 |
| `SAMPLERATE` / `RATE` | サンプリングレート変更（約 4000〜132300Hz）。 |
| `GLITCH` | カメラ画像のグリッチ（音声はリバーブ）。単体で全トグル、`ON`/`TRUE`・`OFF`/`FALSE` で全指定、`CHAT`/`PLAYBACK`/`TIMELAPSE` で個別トグル。 |
| `GRID` | BPM グリッド再生。 |
| `VOICE` | その端末の読み上げモードをトグル（`<index> VOICE ON/OFF` で指定端末を設定）。詳細は [voice.md](./document/voice.md)。 |
| `RANDOM` | PLAYBACK / UPLOAD の再生順をランダム化。 |
| `TWICE` / `HALF` | 現在のサイン波周波数を 2 倍 / 1/2。 |
| `FUSEJI` / `EMOJI` | emoji 表示フラグをトグル。 |
| `FILTER` | 全ストリームの filter フラグをトグル。 |
| `QUANTIZE` | クオンタイズを実行。`EMPTY` や `UPLOAD` で追加されたストリームも対象。 |

### 端末・状態制御

| コマンド | 概要 |
| --- | --- |
| `SELF` | その端末のみで発音する self フラグをトグル。 |
| `FACEDETECT` | 入力端末の顔認識をトグル。既定は ON。ナイトモード中は OFF 固定で ON にできない。 |
| `WEBRTC` | 入力端末ともう1台の間で WebRTC 通話を開始。もう一度入力すると終了。`<index> WEBRTC` で指定番号の端末と通話（自分の番号ならランダム）。コマンド由来の通話は相手端末の承諾が必要。15秒以内に answer が返らない場合は `timeout` で終了する。 |
| `MUTE` / `UNMUTE` | 全端末の音声出力をミュート / 解除。`MUTE ON` / `MUTE OFF` も可。 |
| `NIGHTMODE` / `MORNINGMODE` | 全端末のナイトモードを開始 / 解除。詳細は [nightMode.md](./document/nightMode.md)。 |
| `NO` / `NUMBER` | 各クライアントの index 番号を表示。 |
| `TORCH` / `BLINK` | 端末の照明を点灯（STEADY）／点滅（BLINK）。 |
| `SWITCH` / `ROTATE` | M5 の vibration / rotation リレーをトグル。 |
| `FLOATING` | フローティング表示をトグル。 |
| `WHOLE` | 全画面コマンド表示をトグル。 |
| `LATENCY` | 対象ストリームに `{cmd:"LATENCY"}` を送信。 |
| `MEDIARECORD` | クライアントに録画要求を送信。 |
| `VOSK` | クライアントに Vosk 呼び出しを送信。 |
| `CHATASYNC` | 接続順に「chat」「(async)」を順次送信。 |
| `START` / `SCENARIO` | シナリオを読み込んで実行。 |

`MUTE` / `UNMUTE` は全端末共通の操作です。`MUTE` はトグルではなく常にミュートし、解除は `UNMUTE` または `MUTE OFF` で行います。`ALL MUTE` や `<index> MUTE` も受け付けますが、対象指定に関係なく全端末に適用されます。

### スペース区切りのサブコマンド

第 1 トークンで分岐します（`splitSpace`）。

| 形式 | 概要 |
| --- | --- |
| `<index> <cmd>` | 指定 index の端末に実行（`n,m` や `n-m` で複数指定可）。`<index> WEBRTC` だけは例外で、入力端末と指定 index の端末を通話させる。 |
| `ALL <cmd>` | 全コマンド対象端末へ実行。 |
| `BPM <数値>` | BPM を変更。 |
| `BEAT <数値\|RANDOM> [stream]` | ビート分割再生。 |
| `BUFFER` / `BUFFERSIZE <数値>` | basisBufferSize を変更。 |
| `CLEAR` / `INIT <BUFFER\|REDIS\|stream\|INDEX>` | Redis のバッファ / index を初期化。 |
| `FADE ...` | フェード制御（`FADE IN/OUT [秒]`, `FADE OFF`, `FADE <cmd>`）。 |
| `GAIN <key> [値]` | ゲイン値の設定・表示。値は 0〜2 にクランプ。`gainFromClient` の未知キー・範囲外値は拒否。`CLICK` 以外のゲインは発音中の音量へ即時反映。詳細は [gainController.md](./document/gainController.md)。 |
| `GET` / `YOUTUBE ...` | ライブストリーム取得（`GET LIVESTREAM [query]`）。 |
| `HELP [cmd]` | ヘルプ表示。 |
| `INSERT` / `FIND ...` | Postgres 系へのストリーム保存・検索。 |
| `LOG FILE\|PUT\|EXPORT\|IMPORT\|CLEAR` | コマンドログの保存・読込・削除。 |
| `PA ...` | PA ターゲット制御。 |
| `PLAYBACK <index>` | 指定 index から再生。 |
| `QUANTIZE ...` | クオンタイズパラメータ設定。`CHAT` / `EMPTY` / `UPLOAD` 追加ストリームも指定可。`ALL` は `CHAT` を含む全ストリーム。 |
| `RANDOM RATE ...` | サンプルレートのランダマイズ設定。詳細は [splitRandomRate.md](./document/splitRandomRate.md)。 |
| `RECORD AS <name>` | 別名で録音。 |
| `ROTATE ...` / `SWITCH` | rotation / vibration リレー制御。 |
| `STOP ...` | 部分停止。WebRTC 通話は終了しない（`STOP ALL` は終了）。 |
| `TIMELAPSE FALSE\|OFF` / `TRUE\|ON` / `GET\|FETCH` | 旧 timelapse 収集制御。現在は記録しないため実質 no-op。 |
| `UPLOAD ...` | アップロード。 |
| `VOSK [ON\|OFF\|START\|STOP\|<数値>]` | Vosk 制御。 |
| `HH:MM:SS <cmd>` / `MM:SS <cmd>` | 時刻予約実行。 |
| `MODULATION` / `MOD <数値>` | BPM モジュレーション。 |
| `<cmd> SOLO` | 対象をそのコマンドのみに絞る。 |

`+` 区切り（`splitPlus`）で複数コマンドを同時実行できます。

## 通信プロトコル

- WebSocket は socket.io ではなく raw `ws` です（`vite.config.ts` の `/socket.io` proxy は旧構成の名残）。
- backend: `src/socket/IoFacade.ts` の `IoFacade`（`emit` / `to(id).emit` 風 API）が `src/socket/wsServer.ts` の `new WebSocket.Server({ path: "/ws" })` をラップします。
- frontend: `src/socket/SocketFacade.ts`。指数バックオフ（1〜30 秒）で自動再接続します。
- 30秒間隔の ping/pong heartbeat で切断を監視します。pong が返らない接続は `terminate()` し、通常の close 処理（通話終了・state 削除）を実行します（`src/socket/heartbeat.ts`）。
- 双方向のメッセージ形式は JSON `{ "type": <event>, "data": <payload> }`。`ArrayBuffer` は `{ "__type": "ArrayBuffer", "data": "<base64>" }` に変換して送ります。
- WebRTC シグナリング（`webRtcOfferFromClient` / `webRtcAnswerFromClient` / `webRtcIceFromClient` / `webRtcCallEndFromClient`）は `src/socket/webRtcMessage.ts` で検証し、`types/webRtcType.d.ts` の共有型を使います。
- backend → client の主なイベント: `connected`, `cmdFromServer`, `chatFromServer`, `streamFromServer`, `stringsFromServer`, `voiceFromServer`, `clientSettingsFromServer`, `stopFromServer` など（`faceDetectBlockFromServer` は現在送信されません）。
- client → backend の主なイベント: `connectFromClient`, `charFromClient`, `chatFromClient`, `streamReqFromClient`, `workletBufferFromClient`, `gainFromClient` など。

## 状態の永続化

- `src/state/states/*` の一部は `createPersistedState`（`src/redis/stateRedis.ts`）で生成されます。深い Proxy で監視し、変更を debounce（既定 100ms）して Redis の `state:<name>` に保存します。
- 起動時に `loadAllStates()` で Redis から復元します。
- 永続化される state: `cmdState`（GAIN / FADE / CLICKFREQ など）、`streamState`（bufferSize / filter / grid など）、`currentState`（再生中端末など）、`previousState`、`flagState`、`sampleRateState`、`glitchState`、`arduinoState`、`webState`。
- メモリ常駐（非永続）: `clientState`、`bpmState`、`itsukiState`、`ioState`。
- connector は `src/redis/client.ts`（ioredis）。streamBuffer / chats / counters は `src/redis/streamsRedis.ts`。

## HTTP エンドポイント

| メソッド | パス | 概要 |
| --- | --- | --- |
| GET | `/` | `static/html/index.html` を返す。 |
| GET | `/vosk` | `static/html/vosk.html` を返す。 |
| GET | `/api/voice` | VOICE 読み上げ用の WAV を macOS の `say` で生成（`text` / `lang`）。 |
| GET | `/:name` | 任意パスを `index.html` にフォールバック。 |
| POST | `/api/scenario` | `scenarioItsuki` を起動（実行中なら停止して再起動）。 |
| POST | `/api/nightmode` | ナイトモードを ON/OFF（`body.value` が `true` で ON、`false` で OFF）。 |
| POST | `/api/clear-buffer` | Redis の streamBuffer をクリア（`body.stream` 省略時は `CHAT/EMPTY/KICK/SNARE/HAT` 以外）。 |
| POST | `/api/parameter/reset` | パラメータを初期化（`body.targets` 省略時は全パラメータ。対象は `PORTAMENT/SAMPLERATE/GLITCH/GRID/QUANTIZE/RANDOM/VOICE/FILTER/GAIN/FADE/BPM/CLICKFREQ`。`VOICE` は `voiceLang` も `en-US` に戻す）。 |
| POST | `/api/face-mask` | Redis `chats` の最新エントリの `video`（JPEG Data URL）をSwiftで白抜きし、JSONのBase64 JPEGで返す。リクエスト本文に画像は含めない。`REMOVE_FACE_ENABLED=true` と `REMOVE_FACE_BIN` が必要。 |

`/vosk` は `static/html/vosk.html` が配置されている場合のみ有効です（このリポジトリには含まれていません）。静的ファイルは `packages/backend/static` から配信します。CORS は全許可です。

`POST /api/face-mask` は画像をリクエスト本文に含めないため、`Express.json()` の100KB上限は変更していません。レスポンスはBase64 JPEGを含むため、リバースプロキシのバッファリングとクライアント側のメモリ上限を確認してください。

補足: `src/route.ts` は HTTP ルーティングではなく、socket のルーム / ターゲット選択ヘルパーです。

## 自動化・シナリオ

- `src/scenario/`: JSON シナリオ（相対／絶対時刻）をタイマーで `receiveEnter` に流して実行。`scenarioItsuki` は25分周期で定期実行、`replay` はコマンドログの再生、`faceDetectScenario` は顔検知時の録画要求、`neutral` / `surprised` と `sad` / `angry` / `fearful` / `disgusted` 時の CHAT + PLAYBACK 開始、`surprised` 時の CHAT / PLAYBACK randomrate の停止までの有効化、`happy` 時の WebRTC 通話と CHAT の同時開始、負の4表情の GLITCH.CHAT 有効化（停止時に解除）、`neutral` / `surprised` / `happy` 時の GLITCH.CHAT 解除。検出ループごとの成功／失敗通知を受け取り、2回連続失敗（または通知途絶）から5秒後に全停止する。
- `src/nightMode/`: 19:00〜翌11:00（月曜を除く）に自動でナイトモードを ON/OFF。顔認識は既定 ON だが、ナイトモード中は強制 OFF（`FACEDETECT` でも ON 不可）にし、シナリオを停止する（タイムラプスは常時記録しない）。全端末を暗転・消音する。`POST /api/nightmode` と `NIGHTMODE` / `MORNINGMODE` コマンドでも手動切替できる。詳細は [nightMode.md](./document/nightMode.md)。
- `happy` 表情、または `WEBRTC` コマンドで、開始端末と SnowLeopard / noStream を除くランダムな1台が WebRTC 通話（双方向の音声+映像、P2P、TURN/STUN なし）を行う。`happy` は自動応答、`WEBRTC` コマンドは answerer の承諾後に通話を開始する。`<index> WEBRTC` では指定 index の端末と通話し、自分の index を指定した場合はランダムな相手になる。`happy` では WebRTC 通話と同時に CHAT も開始する。顔認識由来は検出停止の5秒後、コマンド由来は再入力・`STOP`・切断時に終了する。answer が15秒以内に届かない場合は `timeout`、WebSocket の heartbeat で切断を検知した場合は `peer-disconnected` で終了する。詳細は [webRtcCall.md](./document/webRtcCall.md)。
- `src/schedule/`: `HH:MM(:SS)` 指定やログ JSON からの予約実行。
- `src/rotate/`: M5Stack の relay HTTP API（rotation / vibration）制御。
- `src/arduinoAccess/`: Arduino の HTTP API（test / relay / cramp / oneshot）制御。

## 外部サービスと運用スクリプト

- `src/mongo/`: MongoDB 接続と Redis⇔Mongo の取り込み、yesterday 復元ローダー（現在呼び出しはコメントアウト）、flush（呼び出し元なし）。
- `src/mongoAccess/` / `src/stream/toPostgres/`: `DB_HOST` の外部 API（Postgres 系）への保存・取得。
- `packages/backend/scripts/`（package script 未登録。`pnpm -F backend exec tsx scripts/xxx.ts` で手動実行）
  - `redisToMongo.ts`: Redis streamBuffer（PLAYBACK / TIMELAPSE）→ Mongo。
  - `mongoToRedis.ts`: Mongo → Redis（任意で日付フィルタ）。
  - `redisHalveByRecordIndex_rename.ts`: recordIndex グループの間引き（`--dry-run` 対応）。
  - `copyJsonAssets.mjs`: `build` から呼ばれる JSON アセットコピー。

## テスト

- テストランナーは vitest。対象は `<pkg>/test/**/*.test.ts` のみで、値を返す純粋関数・state 依存の純関数が中心です。外部 I/O やブラウザ API 依存は対象外ですが、WebRTC の `callClient` は `RTCPeerConnection` / `MediaStream` / DOM をモックしてシグナリング状態を検証しています。
- backend は `test/setup.ts` で ioredis をモックします（state モジュールを import すると Redis ローダが登録されるため）。
- 方針・対象一覧は `document/backend_test.md` / `document/frontend_test.md` を参照。ローカル関数をテストするため source 側に `export` を追加する方針です。

## 既知の注意点（旧構成の名残・未実装）

- backend は raw `ws` を使用。`vite.config.ts` の `/socket.io` proxy は旧構成の名残です。
- `packages/frontend` の `snow` / `snowleopard` script は `webpack` を呼びますが、webpack 設定・依存はありません（`pnpm -F frontend build` を使用）。
- `src/form/main.ts` はビルド対象外です（`static/html/form.html` は旧ビルドの残骸で、現在の Vite 設定からは生成されません）。
- `src/clientMode/clockMode.ts` / `src/webSocket/*` は参照されていない旧実装です。
