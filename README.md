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
| `document/` | 設計・検証ドキュメント（`redis.md`, `WebSocket.md`, `WebRTC.md`, `WebRTC-E2E.md`, `voice.md`, `videoBuffer.md`, `faceDetect.md`, `faceMask.md`, `gainController.md`, `tile.md`, `Timer.md`, `snowleopard.md`, `splitRandomRate.md`, `generateScenario.md`, `review.md`, `printStatus.md`, `statusStream.md`, `backend_test.md`, `frontend_test.md`, `frontend/quantize.md`）。 |
| `docker/` | Redis / nginx / face-mask sidecar の docker-compose。 |
| `services/face-mask/` | Linux向け顔白抜きsidecar（Python 3.12 + MediaPipe）。`FACEMASK_PROVIDER=sidecar` の既定プロバイダ。 |
| `services/whisper-bridge/` | Whisper STT 用 bridge。backend の `/ws` に疑似クライアントとして接続し、音声チャンクを `whisper-server` で文字起こしする。 |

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
| `FACEMASK_PROVIDER` | `sidecar` | `sidecar`（Linux MediaPipe）または `swift`（macOS Vision）。不正値は `sidecar`。 |
| `FACEMASK_SIDECAR_URL` | `http://127.0.0.1:8091` | face-mask sidecar のURL。 |
| `FACEMASK_SIDECAR_TOKEN` | 未設定 | sidecar との共有Bearerトークン。sidecar側と同じ値にする。 |
| `STATUS_STREAM_INTERVAL_MS` | `150` | ステータス購読者へ変化を push するためのスナップショット比較間隔（ms、20 未満は既定値）。 |
| `FACEMASK_TIMEOUT_MS` | `10000` | 1画像あたりのsidecarタイムアウト。 |
| `FACEMASK_JPEG_QUALITY` | `90` | 白抜き後のJPEG品質（1〜100）。 |
| `FACEMASK_UPPER_ARCH_INSET` | `0.20` | 上部アーチの下げ量（0〜0.45）。 |
| `REMOVE_FACE_ENABLED` | `false` | `FACEMASK_PROVIDER=swift` のとき `true` にする。 |
| `REMOVE_FACE_BIN` | 未設定 | `remove-faces` バイナリの絶対パス。Swift使用時は必須。 |
| `REMOVE_FACE_TIMEOUT_MS` | `60000` | 1画像あたりのSwift処理タイムアウト。 |
| `REMOVE_FACE_CONCURRENCY` | `1` | 同時に起動するSwiftプロセス数。`FACEMASK` は逐次実行するため通常は1。 |
| `REMOVE_FACE_MAX_QUEUE` | `4` | Swift処理の待ち行列上限。 |
| `STT_ENABLED_DEFAULT` | `false` | 接続時の STT 既定状態（backend）。 |
| `STT_BRIDGE_TOKEN` | 未設定 | bridge 接続の任意共有トークン（backend / bridge 共通。未設定なら認証なし）。 |
| `WHISPER_SERVER_URL` | `http://127.0.0.1:8080/inference` | whisper-server の推論 API（bridge）。 |
| `WHISPER_BACKEND_WS_URL` | `wss://127.0.0.1:8888/ws` | bridge が接続する backend の WS URL。 |
| `WHISPER_BACKEND_WS_INSECURE_TLS` | `true` | `true` で自己署名証明書の TLS 検証を無効化する。 |
| `STT_LANGUAGE` / `STT_TEMPERATURE` / `STT_PROMPT` | `ja` / `0.8` / 空 | 推論の初期 runtime config（bridge）。 |
| `STT_INFERENCE_TIMEOUT_MS` | `10000` | 1回の推論 fetch のタイムアウト（bridge）。 |
| `FFMPEG_PATH` | `ffmpeg` | 16kHz へのリサンプリングに使う ffmpeg のパス（bridge）。 |
| `STT_CONFIG_PORT` | `9000` | bridge の runtime config 用ローカル WS ポート。`0` で無効。 |

`FACEMASK <stream>` の既定プロバイダは Linux 向け MediaPipe sidecar です。sidecar は Docker Compose で起動します。macOS Vision を使う場合は `FACEMASK_PROVIDER=swift` と `REMOVE_FACE_BIN` を設定します。詳細は [`document/faceMask.md`](./document/faceMask.md) を参照してください。

```dotenv
FACEMASK_PROVIDER=sidecar
FACEMASK_SIDECAR_URL=http://127.0.0.1:8091
```

```bash
docker compose -f docker/docker-compose.yml up -d face-mask
```

`FACEMASK_SIDECAR_TOKEN` を使う場合は、Compose が読む `docker/.env` と
backend が読むリポジトリ直下の `.env` に同じ値を設定してください。

frontend は `packages/frontend/.env.example` を参照。`VITE_CHAT_SYNC_URL`（既定 `wss://chat.knd.cloud/ws`）は `/webrtc` 用のシグナリング接続先で、変更には再ビルドが必要です。

### Whisper STT

音声認識は `whisper-server` と `services/whisper-bridge` を別プロセスで起動します（`ffmpeg` が必要です）。

```bash
# whisper.cpp のディレクトリで（例: /Users/knd/chat/whisper.cpp）
./build/bin/whisper-server -m models/ggml-tiny.bin -l ja --port 8080 \
  --no-speech-thold 1.0 --logprob-thold -10 --entropy-thold 10

# リポジトリルートで
pnpm -F whisper-bridge dev
pnpm -F whisper-bridge test
```

- bridge は `wss://127.0.0.1:8888/ws`（既定）へ接続し、`connectFromClient` に `clientMode: "sttBridge"`, `urlPathName: "/stt"` を付けて疑似クライアントとして登録します。
- STT の ON/OFF は `WHISPER` コマンドで行います（`WHISPER` で全端末トグル、`WHISPER ON` / `WHISPER OFF` で明示指定、`<index> WHISPER` で個別トグル）。ON のクライアントのマイク音声（Float32 PCM、生のサンプルレート）が backend 経由で bridge へ中継され、bridge が ffmpeg で 16kHz mono s16le に変換して 2 秒チャンクで推論します。
- STT の状態は `CLIENT STATUS`（各クライアントの `stt=0/1`）と `TOTAL STATUS`（`STT_BRIDGE=ON/OFF`）で確認できます。
- 文字起こし結果 `sttFromServer` は全クライアントの canvas に `textPrint` で 4 秒表示されます（HTML としては描画されません）。
- runtime config（`language` / `temperature` / `prompt`）は bridge のローカル WS（既定 `ws://127.0.0.1:9000`）へ `{ "type": "config", "language": "ja", "temperature": 0.8, "prompt": "" }` を送って変更できます。`STT_CONFIG_PORT=0` で無効化します。
- 設計と未決事項は [`document/whisperStt.md`](./document/whisperStt.md) を参照してください。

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
| whisper-bridge 起動 / テスト | `pnpm -F whisper-bridge dev` / `pnpm -F whisper-bridge test` |
| 単一テスト | `pnpm -F backend exec vitest run test/cmd/charProcess.test.ts` |

- lint スクリプトはありません。型チェックは `pnpm -F backend build`（tsc）で行います。
- 実行構成: `pnpm -F frontend build` の成果物を backend が配信します。backend は同じ HTTPS サーバの `/ws` で WebSocket を提供するため、frontend の `main.ts` は同一ホストの `/ws` に接続します。
- 注意: `vite.config.ts` の dev proxy（`/socket.io` → `ws://localhost:8000`）は旧構成の名残で、現行パス `/ws` と一致しません。vite dev server 経由ではそのままでは backend に接続できません。

## クライアントの接続とモード

ブラウザで `https://<host>:8888/`（または任意パス）を開き、クリック / Enter で初期化するとマイク・カメラを取得して接続します。パス名によって挙動が変わります。

| パスに含まれる文字列 | 挙動 |
| --- | --- |
| `pi` | 特定のマイク（`mics[2]`）を使用。 |
| `nosound` | `\` キーの BASS 発音を抑制。 |
| `noStream` / `nostream` | `clientMode: "noStream"` で接続（ストリームを送らない）。 |
| `left` / `right` | マスターと VOICE 読み上げをステレオ左右に振る。 |
| `counter` | 入力文字を回転要求（`rotateReqFromClient`）に使い、一定文字数を超えると読み上げ・サイン波を出すカウンターモード。 |
| `counterbalance` | 端末の加速度センサー値を feedbackGain に反映。 |
| `webrtc` | 初期化を自動実行し、`chat_sync` へ直接 WebRTC 接続する送信端末。 |
| `relay` | `/webrtc` 端末から `/ws` 経由で中継された映像・音声を受信する端末。 |
| `project` | `projection: true` の投影端末。`PROJECT` コマンドのプロジェクトモード対象。詳細は [document/projectMode.md](./document/projectMode.md)。 |

`html/snowleopard.html` は Safari / WebKit 向けのフォールバック（AudioWorklet の代わりに ScriptProcessor、wasm を使わない）です。

`left` / `right` の VOICE 読み上げは、バックエンドの `/api/voice` が macOS の `say` で生成した WAV を Web Audio の panner 経由で再生します。`say` が使えない環境では従来の speechSynthesis（パンなし）にフォールバックします。詳細は [document/voice.md](./document/voice.md) を参照してください。

## キーボード操作

- 機能コマンドを入力し、Enter で実行します。入力内容は接続クライアントに表示されます。
- `Enter`: コマンド実行。未初期化時はマイク・カメラ取得。
- `ArrowUp` / `ArrowDown`: 入力履歴の参照。
- `ArrowLeft` / `Backspace`: 1 文字削除。`Tab` / `ArrowRight`: 入力を消去。
- `Escape`: 全停止（STOP 相当）。GAIN UI表示中はUIも閉じる。
- `\`: BASS のトグル（`nosound` 以外）。
- `GAIN` + Enter: ゲイン UI の表示切替。入力文字列はクリアされます。`MASTER` / `SINEWAVE` / `FEEDBACK` / `WHITENOISE` / `BASS` / `CHAT` / `GLITCH` / `SIMULATE` / `METRONOME` は発音中の音量へ即時反映され、`CLICK` は次回のクリック発音時に反映されます。詳細は [gainController.md](./document/gainController.md) を参照してください。
- 入力が空の状態でスペース: タップで BPM を計測（メトロノーム）。
- `BASSS`: 高音プロパティ付きの BASS。

## コマンド一覧

### 発音・再生（Enter で実行）

| コマンド | 概要 |
| --- | --- |
| `CHAT` | クライアント間で音声・映像をランダムな宛先に送受信して再生。 |
| `CHAT IN 0,1,3` / `CHAT OUT 0,2,4` | CHAT の入力端末 / 出力端末を index のカンマ区切りで制限（設定変更のみ）。未指定は全端末。`CHAT IN ALL` / `CHAT OUT ALL` で各設定を解除、`CHAT ALL` で両方を解除。 |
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
| `RECORD` / `REC` | クライアント側で映像・音声を保持（録画要求）。 |
| `PLAYBACK` / `PLAYBACK <端末index>` | 保持した映像・音声を再生。引数ありは指定端末が録音したバッファのみを再生。 |
| `FACEMASK <stream>` | 対象ストリーム（`PLAYBACK` / `TIMELAPSE` / `UPLOAD`・`RECORD AS` の追加ストリーム）の全画像を白抜きし、元データを残したまま `maskedVideo` として保存。`<stream>_MASKED` を再生専用ストリームとして登録。プロバイダは `FACEMASK_PROVIDER`（既定 sidecar）。実行中は対象ストリームと `<stream>_MASKED` の再生不可。完了時に `FACEMASK DONE` を表示。 |
| `VIDEOBUFFER` | 対象端末で 10 秒録画し、バックエンド (Redis) に直近 1 本を保持。 |
| `PLAYVIDEOBUFFER` | 保持した録画を対象端末で再生。 |
| `TIMELAPSE` | クライアントが定期送信している映像・音声を受信して再生。 |
| `EMPTY` | 空バッファを再生（無音の再生枠）。 |
| `STOP` | 全停止（`Escape` も同じ）。 |

### パラメータ

| コマンド | 概要 |
| --- | --- |
| `PORTAMENT` / `PORT` | サイン波周波数変化を滑らかに（秒指定／単体で 0⇔5 切替）。 |
| `SAMPLERATE` / `RATE` | サンプリングレート変更（約 4000〜132300Hz）。CHAT / PLAYBACK / VIDEOCHAT / VIDEOPLAYBACK 等の再生速度・ピッチが変わる（VIDEOPLAYBACK は VIDEOCHAT 値を共用）。 |
| `GLITCH` | カメラ画像のグリッチ（音声はリバーブ）。単体で全トグル、`ON`/`TRUE`・`OFF`/`FALSE` で全指定、`CHAT`/`PLAYBACK`/`TIMELAPSE` で個別トグル。 |
| `GRID` | BPM グリッド再生。 |
| `VOICE` | その端末の読み上げモードをトグル（`<index> VOICE ON/OFF` で指定端末を設定）。`VOICE MALE` / `VOICE FEMALE` で読み上げ音声の性別を切り替え（`/vosk` を含む全端末、既定は現状の音声選択）。詳細は [voice.md](./document/voice.md)。 |
| `RANDOM` | PLAYBACK / UPLOAD の再生順をランダム化。 |
| `TWICE` / `HALF` | 現在のサイン波周波数を 2 倍 / 1/2。 |
| `FUSEJI` / `EMOJI` | emoji 表示フラグをトグル。 |
| `FILTER` | 全ストリームの filter フラグをトグル。 |
| `QUANTIZE` | クオンタイズを実行。`EMPTY` や `UPLOAD` で追加されたストリームも対象。 |

### 端末・状態制御

| コマンド | 概要 |
| --- | --- |
| `SELF` | その端末のみで発音する self フラグをトグル。 |
| `FACEDETECT` | その端末の顔認識をトグルし、`FACEDETECT true` / `FACEDETECT false` を表示。`ALL FACEDETECT [ON\|TRUE\|OFF\|FALSE]` で全端末を開始 / 停止。 |
| `VIDEOCHAT` | 全 stream 端末で短い録画を中継し合うループをトグル。実行中の再入力、`STOP`、`STOP VIDEOCHAT` で停止する（`STOP VIDEOCHAT` は VIDEOCHAT のみを停止し、実行中の他ストリーム・コマンドは止めない）。`VIDEOCHAT TRUE` / `VIDEOCHAT FALSE` で入力端末を中継対象に追加 / 除外する（既定は stream と同じ）。`<index> VIDEOCHAT TRUE/FALSE` で番号指定した端末を操作する。`VIDEOCHAT IN 0,1,3` / `VIDEOCHAT OUT 0,2,4` で録画側 / 再生側の端末 index を制限し、`VIDEOCHAT IN ALL` / `VIDEOCHAT OUT ALL` / `VIDEOCHAT ALL` で解除する（`videoChatTarget` とは AND）。OUT のみの端末は再生のみ行い、並行して IN 端末へ次クリップの録画を依頼する。`VIDEOCHAT 0.5-2.5` のように秒で範囲を指定すると、ランダムな録画長を変更できる（下限は 0.3 秒未満なら 0.3 秒、上限は 10 秒、既定は 0.3〜1.0 秒。`min>max` はエラー、設定は Redis 永続化され `INIT` で既定値に戻る）。対象状態は `CLIENT STATUS` の `videochat=0/1` で確認できる。PROJECT ON 時は再生速度 0.3 倍速以上で非 project 端末が音声+映像・project 端末が映像のみ TILE、0.3 倍速未満で project 端末が音声+映像 TILE・ランダムな非 project 対象端末が映像のみ全画面になる（[projectMode.md](./document/projectMode.md)）。 |
| `VIDEORECORD` | 登録クライアント全員（Tab5・noStream を除く）が 0.1〜1.5 秒の独立した録画を 1 端末 10 本ずつ WebSocket で送信し、Redis キュー（最大 300 チャンク / 256MiB、最終更新から 24 時間で失効）へ追記する。送信中は全端末に `VIDEORECORD` を表示する。実行中の再入力は無視し、`STOP VIDEORECORD` / `STOP` で中断する（キューは残す）。 |
| `VIDEOPLAYBACK` | 蓄積チャンクを登録クライアント全員（Tab5 を除く）から一様ランダムに選んだ端末へ 1 チャンクずつ送信し、再生終了通知で次へ進む。正常終了したチャンクはキュー末尾へ戻して繰り返し、エラー・切断・タイムアウト時は破棄する。キューが空なら終了する。実行中の再入力は無視し、`STOP VIDEOPLAYBACK` / `STOP` で停止する（キューは残す）。再生速度と PROJECT モード時の TILE / ミラー振り分けは `SAMPLERATE` の VIDEOCHAT 値に従う。 |
| `MUTE` / `UNMUTE` | 全端末の音声出力をミュート / 解除。`MUTE ON` / `MUTE OFF` も可。 |
| `NOISECANCEL` | FEEDBACK 発音中と CHAT 送信中のフィードバック除去（NLMS）をトグル。PLAYBACK / TIMELAPSE は対象外。引数なしで全端末、`<index> NOISECANCEL` で指定端末のみ。 |
| `NO` / `NUMBER` | 各クライアントの index 番号を表示。 |
| `STEADY` / `BLINK` | torch 対応端末の照明を常灯（`STEADY`）／点滅（`BLINK`、BPM に追従）に切り替える。`TORCH` は `BLINK` の別名。引数なしは全 torch 対応端末、`<index> STEADY` / `<index> BLINK` で個別指定。同じコマンドの再実行で消灯、`STOP` / `STOP ALL` で全消灯。非対応端末を指定した場合は入力元に `torch not supported` を表示。 |
| `SWITCH` / `ROTATE` | M5 の vibration / rotation リレーをトグル。 |
| `PROJECT` | プロジェクトモードをトグル。`/project` 端末が無ければ入力端末に `no project` を表示。サイン波 220Hz・ストリーム 13230Hz（0.3倍速）の閾値で project / 非 project に振り分け、画像は project 端末へ TILE mirror する。詳細は [document/projectMode.md](./document/projectMode.md)。 |
| `FLOATING` | フローティング表示をトグル。 |
| `WHOLE` | 全画面コマンド表示をトグル。 |
| `LATENCY` | 対象ストリームに `{cmd:"LATENCY"}` を送信。 |
| `MEDIARECORD` | クライアントに録画要求を送信。 |
| `VOSK` | クライアントに Vosk 呼び出しを送信。 |
| `CHATASYNC` | 接続順に「chat」「(async)」を順次送信。 |
| `START` / `SCENARIO` | シナリオを読み込んで実行。 |

`MUTE` / `UNMUTE` は全端末共通の操作です。`MUTE` はトグルではなく常にミュートし、解除は `UNMUTE` または `MUTE OFF` で行います。`ALL MUTE` や `<index> MUTE` も受け付けますが、対象指定に関係なく全端末に適用されます。

`NOISECANCEL` は端末ごとの状態を持ちます。引数なしは「全端末が ON なら全 OFF、1 台でも OFF なら全 ON」の一括トグル、`<index> NOISECANCEL` は指定端末だけのトグルです。NLMS は AudioWorklet 利用時のみ有効で、`/snowleopard` では no-op になります。CHAT では送信マイクだけに適用し、PLAYBACK / TIMELAPSE の送信は生マイクのままです。

### スペース区切りのサブコマンド

第 1 トークンで分岐します（`splitSpace`）。

| 形式 | 概要 |
| --- | --- |
| `<index> <cmd>` | 指定 index の端末に実行（`n,m` や `n-m` で複数指定可）。 |
| `ALL <cmd>` | 全コマンド対象端末へ実行。 |
| `ALL FACEDETECT [ON\|TRUE\|OFF\|FALSE]` | 全端末の顔認識を開始（引数なし / `ON` / `TRUE`）または停止（`OFF` / `FALSE`）。トグルではない。 |
| `BPM <数値>` | BPM を変更。 |
| `BEAT <数値\|RANDOM> [stream]` | ビート分割再生。 |
| `BUFFER` / `BUFFERSIZE <数値>` | basisBufferSize を変更。 |
| `CLEAR` / `INIT <BUFFER\|REDIS\|stream\|INDEX>` | Redis のバッファ / index を初期化。引数なしの `INIT` は全ストリームバッファを消去し、`state:*` を初期値へ戻してから `INIT DONE` を表示。 |
| `FADE ...` | フェード制御（`FADE IN/OUT [秒]`, `FADE OFF`, `FADE <cmd>`）。 |
| `GAIN <key> [値]` | ゲイン値の設定・表示。値は 0〜2 にクランプ。`gainFromClient` の未知キー・範囲外値は拒否。`CLICK` 以外のゲインは発音中の音量へ即時反映。詳細は [gainController.md](./document/gainController.md)。 |
| `GET` / `YOUTUBE ...` | ライブストリーム取得（`GET LIVESTREAM [query]`）。 |
| `HELP [cmd]` | ヘルプ表示。 |
| `INSERT` / `FIND ...` | Postgres 系へのストリーム保存・検索。 |
| `LOG FILE\|PUT\|EXPORT\|IMPORT\|CLEAR` | コマンドログの保存・読込・削除。 |
| `PA ...` | PA ターゲット制御。 |
| `PLAYBACK <端末index>` | 指定した端末 index（`<index> <cmd>` と同じ番号）が録音したバッファのみを再生。引数なしは全バッファ。 |
| `QUANTIZE ...` | クオンタイズパラメータ設定。`CHAT` / `EMPTY` / `UPLOAD` 追加ストリームも指定可。`ALL` は `CHAT` を含む全ストリーム。 |
| `RANDOM RATE ...` | サンプルレートのランダマイズ設定（CHAT / PLAYBACK / TIMELAPSE / EMPTY / VIDEOCHAT）。VIDEOCHAT は有効時にクリップ再生ごとの実効値で速度と PROJECT 振り分けを決める。詳細は [splitRandomRate.md](./document/splitRandomRate.md)。 |
| `RECORD AS <name>` | 別名で録音。 |
| `ROTATE ...` / `SWITCH` | rotation / vibration リレー制御。 |
| `STOP ...` | 部分停止。`STOP VIDEOCHAT` は VIDEOCHAT のみ、`STOP VIDEORECORD` は録画のみ、`STOP VIDEOPLAYBACK` は再生のみを停止する（新コマンドはいずれもキューを残す）。 |
| `TIMELAPSE FALSE\|OFF` / `TRUE\|ON` / `GET\|FETCH` | timelapse の収集制御。 |
| `UPLOAD ...` | アップロード。 |
| `VOSK [ON\|OFF\|START\|STOP\|FR\|EN\|JA\|TIMBRE [ON\|OFF]\|<数値>]` | Vosk 制御。`FR` / `EN` / `JA` で `/vosk` ページがロードするモデルを切り替える（既定は `FR`、`INIT` で `FR` に戻る）。`TIMBRE` は `/vosk` の母音・子音寄り加工（フォルマント強調＋子音風バースト）を ON/OFF し、引数なしでトグルする（既定 ON、`INIT` で ON）。 |
| `HH:MM:SS <cmd>` / `MM:SS <cmd>` | 時刻予約実行。 |
| `MODULATION` / `MOD <数値>` | BPM モジュレーション。 |
| `<cmd> SOLO` | 対象をそのコマンドのみに絞る。 |

`+` 区切り（`splitPlus`）で複数コマンドを同時実行できます。

`PLAYBACK <端末index>` は、録音時に保存した端末 index で絞り込みます。録音済みバッファに端末情報が無い旧データは、引数なしの `PLAYBACK` でのみ再生できます。`RANDOM` 中は同じ端末のバッファ内でランダム再生します。再生先は従来どおりランダムな stream client です。詳細は [playbackByClient.md](./document/playbackByClient.md)。

## 通信プロトコル

- WebSocket は socket.io ではなく raw `ws` です（`vite.config.ts` の `/socket.io` proxy は旧構成の名残）。
- backend: `src/socket/IoFacade.ts` の `IoFacade`（`emit` / `to(id).emit` 風 API）が `src/socket/wsServer.ts` の `new WebSocket.Server({ path: "/ws" })` をラップします。
- frontend: `src/socket/SocketFacade.ts`。指数バックオフ（1〜30 秒）で自動再接続します。
- 双方向のメッセージ形式は JSON `{ "type": <event>, "data": <payload> }`。`ArrayBuffer` は `{ "__type": "ArrayBuffer", "data": "<base64>" }` に変換して送ります。
- backend → client の主なイベント: `connected`, `cmdFromServer`, `chatFromServer`, `streamFromServer`, `stringsFromServer`, `voiceFromServer`, `clientSettingsFromServer`, `stopFromServer` など。
- client → backend の主なイベント: `connectFromClient`, `charFromClient`, `chatFromClient`, `streamReqFromClient`, `workletBufferFromClient`, `gainFromClient` など。

## 状態の永続化

- `src/state/states/*` の一部は `createPersistedState`（`src/redis/stateRedis.ts`）で生成されます。深い Proxy で監視し、変更を debounce（既定 100ms）して Redis の `state:<name>` に保存します。
- 起動時に `loadAllStates()` で Redis から復元します。
- 永続化される state: `cmdState`（GAIN / FADE / CLICKFREQ など）、`streamState`（bufferSize / filter / grid など）、`currentState`（再生中端末など）、`previousState`、`flagState`、`sampleRateState`、`glitchState`、`arduinoState`、`webState`。
- メモリ常駐（非永続）: `clientState`、`bpmState`、`itsukiState`、`webRtcServerState`、`relayState`、`ioState`。
- connector は `src/redis/client.ts`（ioredis）。streamBuffer / chats / counters は `src/redis/streamsRedis.ts`。

## HTTP エンドポイント

| メソッド | パス | 概要 |
| --- | --- | --- |
| GET | `/` | `static/html/index.html` を返す。 |
| GET | `/vosk` | `static/html/vosk.html` を返す。 |
| GET | `/rotate` | `static/html/rotate.html` を返す。 |
| GET | `/api/voice` | VOICE 読み上げ用の WAV を macOS の `say` で生成（`text` / `lang` / `gender`）。 |
| GET | `/api/vosk-model` | `/vosk` ページがロードする Vosk モデル設定（`{ model, url, voiceLang, timbreEnabled }`）を返す。 |
| GET | `/:name` | 任意パスを `index.html` にフォールバック。 |
| POST | `/api/scenario` | `scenarioItsuki` を起動（実行中なら停止して再起動）。 |
| POST | `/api/clear-buffer` | Redis の streamBuffer をクリア（`body.stream` 省略時は `CHAT/EMPTY/KICK/SNARE/HAT` 以外）。 |
| POST | `/api/parameter/reset` | パラメータを初期化（`body.targets` 省略時は全パラメータ。対象は `PORTAMENT/SAMPLERATE/GLITCH/GRID/QUANTIZE/RANDOM/VOICE/FILTER/GAIN/FADE/BPM/CLICKFREQ`。`VOICE` は `voiceLang` を `en-US`、`voiceGender` を `default` に戻す）。 |

`/vosk` と `/rotate` は `static/html/vosk.html` / `rotate.html` が配置されている場合のみ有効です（このリポジトリには含まれていません）。静的ファイルは `packages/backend/static` から配信します。CORS は全許可です。

補足: `src/route.ts` は HTTP ルーティングではなく、socket のルーム / ターゲット選択ヘルパーです。

## 自動化・シナリオ

- `src/scenario/`: JSON シナリオ（相対／絶対時刻）をタイマーで `receiveEnter` に流して実行。`scenarioItsuki` は定期実行、`replay` はコマンドログの再生。
- `src/schedule/`: `HH:MM(:SS)` 指定やログ JSON からの予約実行。
- `src/rotate/`: M5Stack の relay HTTP API（rotation / vibration）制御。
- `src/arduinoAccess/`: Arduino の HTTP API（test / relay / cramp / oneshot）制御。

## WebRTC / 中継

- `/webrtc` 端末は `chat_sync`（`VITE_CHAT_SYNC_URL`、既定 `wss://chat.knd.cloud/ws`）へ直接接続する P2P 通話。
- `/relay` 端末は backend の `src/relay/` を介して、`/webrtc` 送信端末の映像・音声を最大 3 受信端末へ中継します。

## 外部サービスと運用スクリプト

- `src/mongo/`: MongoDB 接続と Redis⇔Mongo の取り込み、yesterday 再生ロード、flush。
- `src/mongoAccess/` / `src/stream/toPostgres/`: `DB_HOST` の外部 API（Postgres 系）への保存・取得。
- `packages/backend/scripts/`（package script 未登録。`pnpm -F backend exec tsx scripts/xxx.ts` で手動実行）
  - `redisToMongo.ts`: Redis streamBuffer（PLAYBACK / TIMELAPSE）→ Mongo。
  - `mongoToRedis.ts`: Mongo → Redis（任意で日付フィルタ）。
  - `redisHalveByRecordIndex_rename.ts`: recordIndex グループの間引き（`--dry-run` 対応）。
  - `copyJsonAssets.mjs`: `build` から呼ばれる JSON アセットコピー。

## テスト

- テストランナーは vitest。対象は `<pkg>/test/**/*.test.ts` のみで、値を返す純粋関数・state 依存の純関数が中心です。外部 I/O やブラウザ API 依存は対象外です。
- backend は `test/setup.ts` で ioredis をモックします（state モジュールを import すると Redis ローダが登録されるため）。
- 方針・対象一覧は `document/backend_test.md` / `document/frontend_test.md` を参照。ローカル関数をテストするため source 側に `export` を追加する方針です。

## 既知の注意点（旧構成の名残・未実装）

- backend は raw `ws` を使用。`vite.config.ts` の `/socket.io` proxy は旧構成の名残です。
- `packages/frontend` の `snow` / `snowleopard` script は `webpack` を呼びますが、webpack 設定・依存はありません（`pnpm -F frontend build` を使用）。
- `src/form/main.ts` はビルド対象外です（`static/html/form.html` は旧ビルドの残骸で、現在の Vite 設定からは生成されません）。
- `src/clientMode/clockMode.ts` / `src/webSocket/*` は参照されていない旧実装です。
