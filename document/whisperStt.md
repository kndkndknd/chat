# Whisper STT 統合設計

更新: 2026-12-22 / ブランチ: `feat/whisper-stt` / 状態: 実装済み（Phase 1〜5 反映、未コミット）

## 目的

chat システムに Whisper ベースの音声認識 (STT) を追加する。マイク入力から得た音声チャンクを文字起こしし、テキストとしてクライアントへ表示・中継する。

非目標:

- 音声ストリームへの再注入 (STT テキストは CHAT キューを通さず表示のみ)
- 翻訳、話者分離、常時録音 (プライバシー上の配慮)

## 現状 (確認済み)

| 項目 | 状態 |
| --- | --- |
| `whisper.cpp` | `/Users/knd/chat/whisper.cpp` に clone (git `c331e9ca`)、Metal 対応でビルド済み (`build/libggml-metal.dylib` 等、バージョン 1.9.6) |
| `whisper-server` | `127.0.0.1:8080` で稼働中。起動引数は確認済み: `./build/bin/whisper-server -m models/ggml-tiny.bin -l ja --port 8080 --no-speech-thold 1.0 --logprob-thold -10 --entropy-thold 10` |
| モデル | `models/ggml-tiny.bin` (77MB) をダウンロード済み。**tiny を採用** (決定済み)。`ggml-small.bin` も存在するが未使用 |
| プロトタイプ | `/Users/knd/chat/whisper-bridge/server.ts` (未コミット、リポジトリ外) |
| chat_dev 側 | `feat/whisper-stt` ブランチに backend / frontend / `services/whisper-bridge` を実装済み（コミットなし） |

プロトタイプの挙動 (コード読みで確認):

- `ffmpeg -f avfoundation` でローカルマイク取得 → 16kHz mono s16le
- 2 秒チャンク (64,000 bytes) 単位で 44 バイト WAV ヘッダを付加
- `POST http://127.0.0.1:8080/inference` (`file` / `response_format=json` / `language` / `temperature` / `prompt`)
- 結果を WebSocket (:9000) で全クライアントへ `{ type: "final", text, t }` としてブロードキャスト
- `{ type: "config" }` メッセージで `language` (既定 `ja`) / `temperature` (0.8) / `prompt` を実行中に書き換え可能
- 処理中は最新 1 チャンク分だけバッファを残し、遅延を溜めない (busy フラグ)

### 未確認・未評価

- 本機での推論レイテンシ / スループット (ベンチ未計測)
- ggml-tiny の日本語精度 (small との比較未実施)
- （解消済み）`whisper-server` の起動引数は `ps` で確認済み（上表の通り）

## アーキテクチャ (決定: 独立プロセスの bridge)

```
[ブラウザクライアント]                [chat_dev backend]              [whisper-bridge]         [whisper-server]
  |  sttAudioFromClient (WS /ws)        |                                |                         |
  |------------------------------------->|  sttAudioFromServer (WS)       |                         |
  |                                     |--------------------------------->|  POST /inference (WAV) |
  |                                     |                                |------------------------>|
  |                                     |  sttResultFromClient (WS)      |   text (ggml-tiny/Metal)|
  |                                     |<---------------------------------|<------------------------|
  |  sttFromServer (WS)                 |                                |                         |
  |<-------------------------------------|                                |                         |
```

独立プロセスとする理由:

- whisper.cpp / ffmpeg 依存を backend (`packages/backend`) から分離できる。face-mask sidecar (`services/face-mask` + `FACEMASK_SIDECAR_URL`) と同じ思想
- bridge は単独で再起動・差し替えでき、backend の Node16 モジュール環境にネイティブ依存を持ち込まない
- プロトタイプがすでにこの形 (`whisper-bridge/server.ts`) で動作実績がある

backend が bridge へ直接 HTTP する案 (faceMask sidecar 方式) もあるが、音声チャンクは連続ストリームであり、張った WS 接続の方が自然なため WS を採用する (bridge 側から backend `/ws` へ接続する形)。

実装上の補足:

- backend の WS パスは `/ws` 固定のため、bridge は `wss://<host>/ws` へ接続し、`connectFromClient` に `clientMode: "sttBridge"` / `urlPathName: "/stt"` を付けて疑似クライアント登録する。backend は `connectFromClient` ハンドラ内でこれを通常クライアント処理より先に判定するため、既存の URL パス feature flag (`/1` `/2` `/3` / `project` 等) には影響しない。
- `STT_BRIDGE_TOKEN` が backend に設定されている場合、`connectFromClient.sttToken` の一致を要求する（不一致は close 1008）。未設定なら従来どおり認証なし。
- bridge は backend へ結果 (`sttResultFromClient`) を返すほか、ローカル専用 `127.0.0.1` の config WS (`STT_CONFIG_PORT`、既定 9000、`0` で無効) で prototype 互換の runtime config メッセージを受け付ける。

## コンポーネント設計

### 1. whisper-server (変更なし・運用のみ)

- `whisper.cpp/build/bin/whisper-server`、`127.0.0.1:8080` のみ bind (セキュリティ要件)
- モデル: `models/ggml-tiny.bin`、推論バックエンド: Metal
- 起動引数は確認済みの値を README に記載する:
  `./build/bin/whisper-server -m models/ggml-tiny.bin -l ja --port 8080 --no-speech-thold 1.0 --logprob-thold -10 --entropy-thold 10`

### 2. whisper-bridge (プロトタイプ → `services/whisper-bridge/`)

face-mask と同じく `services/` 配下への移動を最終形とする。Phase 1 では現行の `/Users/knd/chat/whisper-bridge` に置く。

責務:

1. chat_dev backend の `/ws` へ **STT 疑似クライアント**として接続 (URL パス `/stt` を提案。backend のパス feature flag 慣習に準拠。`projection: true` 等との兼ね合いは未確認)
2. STT 有効クライアントからの音声チャンク (`sttAudioFromServer`) を受信 (source clientId 付き)
3. リサンプリング: backend 中継はクライアントの生のサンプルレートをそのまま転送し、bridge 側で 16kHz mono s16le へ変換する (ffmpeg を使用。フロントにリサンプリング実装を持たせない）。クライアント音声は Float32 little-endian PCM として backend を経由し、bridge がクライアントごとに 2 秒分蓄積してから ffmpeg (`-f f32le -ar <clientRate> -ac 1 -i pipe:0 -ar 16000 -ac 1 -f s16le pipe:1`) で 1 チャンクずつ変換する。出力は 64,000 bytes に正規化 (不足はゼロ埋め、超過は切り詰め) する。
4. 2 秒チャンクに蓄積 → WAV 化 → `POST /inference` (単一 serial、busy 中は最新 1 チャンクのみ保持する方針はプロトタイプ踏襲。複数クライアント時は clientId ごとに蓄積し、推論は全体で直列)
5. 結果を `sttResultFromClient` `{ clientId, text, t }` として backend へ返す
6. runtime config (`language` / `temperature` / `prompt`) はローカル (127.0.0.1) の WS サーバー (`STT_CONFIG_PORT`, 既定 9000) で prototype 互換の `{ type: "config", ... }` メッセージにより変更可能

ffmpeg 由来のローカルマイク入力は**統合版では撤廃**する (ブラウザクライアントが音声源になる)。プロトタイプとしての standalone 実行モードは残してよい (未確認: 残すかどうかは要確認)。

### 3. chat_dev backend 追加

新規 WS メッセージ (`validateMessage.ts` に型とバリデーションを追加):

| 方向 | メッセージ | ペイロード |
| --- | --- | --- |
| client → backend | `sttToggleFromClient` | `{ enabled: boolean }` (クライアント単位の STT ON/OFF。登録済みクライアントのみ受理) |
| client → backend | `sttAudioFromClient` | `{ audio: ArrayBuffer, sampleRate: number }` (Float32 little-endian、`MAX_AUDIO_BYTES`=4MB 以下、`sampleRate` は 0 超〜192000) |
| backend → bridge | `sttAudioFromServer` | `{ clientId: string, audio: ArrayBuffer, sampleRate: number }` |
| bridge → backend | `sttResultFromClient` | `{ clientId: string, text: string, t?: number }` (`clientId` は登録済みクライアント、text は 4096 文字以下。送信元が現在の bridge であることも検証) |
| backend → client | `sttFromServer` | `{ text: string, from?: string, t?: number }` (全クライアントへブロードキャスト) |
| backend → client | `sttStatusFromServer` | `{ enabled: boolean, bridgeConnected: boolean }` (接続直後・トグル時・bridge 接続/切断時にクライアントへ通知) |
| client → backend (bridge) | `connectFromClient` | `{ clientMode: "sttBridge", urlPathName: "/stt", sttToken?: string }` で bridge を識別 |

バイナリは既存 `SocketFacade` 慣習 (`__type: "ArrayBuffer"` + base64) をそのまま使う。

処理フロー (`socket/wsServer.ts` の dispatch に追加):

- `sttAudioFromClient`: バリデーション → STT 有効時のみ bridge 接続へ転送。backend はバッファを持たず転送のみ (蓄積は bridge 側の一箇所に絞る)
- `sttResultFromClient`: `clientId` が `clientState.client` の登録済み IDであることを backend 側で検証 (bridge からの偽装・誤 ID を弾く)。承認時 `sttFromServer` を emit
- STT 状態は `state/states/sttState.ts` に追加 (`enabledClients: Set<string>`, `bridgeClientId: string | null`)。Redis 永続化は行わない (接続状態に依存する一時的なデータのため。night-mode アーカイブは保存対象外)
- bridge 切断時: STT 状態をクリアし、有効だったクライアントへ `stringEmit("STT: OFF", undefined, clientId)` で通知し、全登録クライアントへ `sttStatusFromServer` (enabled=false, bridgeConnected=false) を送る
- 通常クライアント切断時は `enabledClients` から除去。`STT_ENABLED_DEFAULT=true` の場合は `connectFromClient` 成功時に有効化する（既定 false）

表示先の既定: **全クライアントへブロードキャスト** (テキストは軽量、チャットツールとして自然)。送信者のみ表示にする構成は bridge config または backend env (`STT_BROADCAST`) で切替可能にする (**推測**: 決定は未確認、既定のみ実装し切替は将来)。

### 4. frontend 追加

- 表示は `WHISPER` コマンドで制御する（`WHISPER` / `WHISPER ON` / `WHISPER OFF`、`<index> WHISPER` で個別）。状態は `CLIENT STATUS` の `stt=0/1` と `TOTAL STATUS` の `STT_BRIDGE=ON/OFF` で表示する。画面右上の UI ボタンは廃止し、`sttStatusFromServer` は `sttState` の同期のみに使う
- マイク取得: 既存 `initialize.ts` の `getUserMedia` → `chatWorklet` 経路を再利用。`chatWorklet.ts` の AudioWorklet バッファを、STT 有効時に `sttAudioFromClient` (`{ audio: ArrayBuffer, sampleRate: audioContext.sampleRate }`) として追加送信する。チャット/TIMELAPSE 等の送信フラグがすべて OFF でも STT 有効なら送信する（初期化前はマイクが無いため送信されない）
- `sttFromServer` の表示: 既存 `stringsFromServer` 表示 (`socket.ts:384`) とは別メッセージとし、専用ハンドラで既存 canvas の `textPrint(text, { timeout: true, timeoutDuration: 4000 })` により表示する。canvas の fillText 描画のため HTML として解釈されず XSS リスクはない

## チャンク・バッファ方針

| 項目 | 値 | 根拠 |
| --- | --- | --- |
| チャンク長 | 2 秒 | プロトタイプ踏襲 |
| フォーマット | 16kHz mono s16le WAV (64,000 bytes/チャンク + 44 バイトヘッダ) | whisper-server の入力要件 |
| 推論 | 全体で単一 serial、busy 中は最新 1 チャンクのみ保持 (clientId ごとに蓄積) | プロトタイプ踏襲 (遅延の積み上げ防止) |
| エンドツーエンド遅延 | チャンク 2 秒 + 推論時間。**tiny / Metal での実測は未確認** | 推定 2〜4 秒 (推測) |

将来改善 (未実装):

- 固定チャンクは発話を途中切断する。whisper.cpp には Silero VAD 用ツール (`download-vad-model.sh` / `test-vad`) があり、発話区切り検出に使える (導入は未設計)
- 途中結果 (partial) の扱いは未確認。当面は final のみ表示とする

## 設定 (環境変数)

| 変数 | 置き場所 | 既定 | 説明 |
| --- | --- | --- | --- |
| `WHISPER_SERVER_URL` | bridge | `http://127.0.0.1:8080/inference` | 推論 API |
| `WHISPER_BACKEND_WS_URL` | bridge | `wss://127.0.0.1:8888/ws` | 接続先 backend（ローカル直結を既定） |
| `WHISPER_BACKEND_WS_INSECURE_TLS` | bridge | `true` | 自己署名証明書の TLS 検証を無効化。`false` で検証する |
| `STT_LANGUAGE` / `STT_TEMPERATURE` / `STT_PROMPT` | bridge | `ja` / `0.8` / 空 | 初期 runtime config |
| `STT_INFERENCE_TIMEOUT_MS` | bridge | `10000` | inference fetch のタイムアウト |
| `FFMPEG_PATH` | bridge | `ffmpeg` | リサンプリングに使う ffmpeg |
| `STT_CONFIG_PORT` | bridge | `9000` | runtime config 用ローカル (127.0.0.1) WS ポート。`0` で無効 |
| `STT_BRIDGE_TOKEN` | backend / bridge 共通 | 未設定 | bridge 接続の任意共有トークン。未設定なら認証なし |
| `STT_ENABLED_DEFAULT` | backend | `false` | 接続時の STT 既定状態 (privacy 配慮) |

`.env_sample` と README に追記する。

## エラー処理・制限

- **whisper-server 停止**: bridge は fetch エラーをログし、そのチャンクを破棄して次チャンクへ進む。backend への error 通知は行わない (表示が途切れるのみ)。理由: STT は補助機能であり、切断通知は過剰 (決定案)
- **タイムアウト**: inference fetch に 10 秒タイムアウト (`STT_INFERENCE_TIMEOUT_MS` で変更可能。実測後に調整)
- **多重クライアント**: 1 台の whisper-server は serial 推論のため、同時 STT クライアントが増えるとレイテンシが直列に積もる。**スループットは未計測**。MVP では実運用台数を想定し、超過時は bridge 側で捨てる
- **サイズ検証**: `sttAudioFromClient` は既存 `MAX_AUDIO_BYTES` に準拠。`clientId` / `text` の長さは既存 `MAX_SOURCE_LENGTH` 等の慣習に合わせる

## セキュリティ

- whisper-server は `127.0.0.1` のみ bind (現状確認済み)
- bridge ↔ backend は同一ホスト間の WS。backend が HTTPS のため `wss:` になるが、自己署名証明書のため `WHISPER_BACKEND_WS_INSECURE_TLS` 既定 true で検証を無効化する。公開ホスト接続時は `false` にして検証する
- bridge 接続は `clientMode: "sttBridge"` + `urlPathName: "/stt"` で識別し、`STT_BRIDGE_TOKEN` を設定した場合は共有トークンを照合する。`sttResultFromClient` は現在の bridge 接続からのみ受理する
- runtime config 用 WS は `127.0.0.1` のみ bind する
- STT テキストは canvas の `fillText` で描画するため HTML として解釈されない (XSS 対策)。canvas 描画は既存 `stringsFromServer` と共有する
- STT は既定 OFF。ブラウザ側マイク permission と合わせて二重の同意を確保する

## テスト計画

- ユニット (vitest、既存 `test/` 規約準拠):
  - backend: `test/stt/config.test.ts` / `test/stt/handlers.test.ts` / `test/stt/validateMessage.test.ts`。`validateMessage` の stt 型バリデーション、`sttResultFromClient` の送信元・clientId 検証、転送・切断通知を確認
  - bridge: `services/whisper-bridge/test/` に config、PCM→WAV ヘッダ値、ffmpeg 呼び出しのモック検証、チャンク蓄積、直列推論と最新 1 チャンク保持、protocol の ArrayBuffer 変換、config メッセージ適用のテスト
  - frontend: `socketHandler.test.ts` に `sttFromServer` の textPrint 表示と `sttStatusFromServer` の状態更新テストを追加
- 結合 (手動): whisper-server + bridge + backend + ブラウザを起動し、実マイクで文字起こし表示とレイテンシを計測（未実施）
- 既存テストへの影響: 新規メッセージ・新規 workspace package の追加のみ。`pnpm -F backend test` / `pnpm -F frontend test` / `pnpm -F whisper-bridge test` で回帰確認

## 実装ステップ

1. **Phase 1** (単体): プロトタイプを整理 (エラー処理、設定の一元化)。このリポジトリには含めない
2. **Phase 2**: `services/whisper-bridge/` として移設し、backend `/ws` への STT 疑似クライアント接続を実装（完了。pnpm workspace に `services/*` を追加し、`ws` / `dotenv` を依存に追加）
3. **Phase 3**: backend に stt メッセージ型・バリデーション・転送・状態管理を追加 (topic ブランチ内、コミットは意味のある単位に分割)（実装完了、コミット未実施）
4. **Phase 4**: frontend に STT トグルと表示を追加（完了）
5. **Phase 5**: `.env_sample` / README / 本文書を更新し、結合動作確認（更新完了。結合動作確認は未実施）

## 懸念・未決事項

- **精度**: ggml-tiny の日本語認識精度は未確認。実用に不足すれば small への切替を想定 (モデルパスは bridge config で切替可能にする余地あり)
- **多重クライアントの遅延**: 直列推論のため 2 台以上同時に STT すると体感遅延が線形増加 (推測)。VAD + 短チャンク化で緩和する手はある
- **リサンプリング**: 現状は ffmpeg を必須依存として使用する（ユーザー決定）。ffmpeg 依存は bridge の配布の容易性を損なうため、**純 JS (線形補間) 実装への置き換えは残課題**とする。Float32 PCM を直接受け取る構成なので、純 JS でも 16kHz 変換は十分実用可能な可能性があり、検討・評価は未実施
- **bridge 疑似クライアントの URL パス**: 実装では backend の WS パス `/ws` を使い、`connectFromClient` の `clientMode: "sttBridge"` / `urlPathName: "/stt"` で識別する形に決着。`connectFromClient.ts` ではなく `wsServer.ts` で通常クライアント処理より先に判定するため、既存の URL パス feature flag (`/1` `/2` `/3`、`project` 系) との衝突はない
- **STT 状態の Redis 永続化**: 行わない方針で実装。`sttState` は in-memory のみで、night-mode アーカイブとの関係は未確認のまま（保存対象外として扱う）
- **runtime config の変更経路**: bridge のローカル (127.0.0.1:9000) config WS を残した。backend 経由で遠隔変更したい場合は `sttConfigFromClient` 等の追加を検討する（未実装）
- **結合動作確認**: whisper-server + bridge + backend + ブラウザ実機での文字起こし表示・レイテンシ計測は未実施
- **bridge のクライアント蓄積 Map**: bridge は backend からクライアント切断を通知されないため、蓄積バッファ (`clientId` ごと) はプロセス終了まで保持される。小規模運用では問題ないが、長時間の接続入れ替わりが多い場合は backend からの切断通知や idle クリーンアップを追加する余地がある（未実装）

## 参考

- プロトタイプ: `/Users/knd/chat/whisper-bridge/server.ts`
- whisper.cpp: `/Users/knd/chat/whisper.cpp` (README.md、`models/download-ggml-model.sh`)
- 既存 sidecar の実装パターン: `services/face-mask/`、`packages/backend/src/faceMask/config.ts`
- WS メッセージ規約: `packages/backend/src/socket/validateMessage.ts`、`packages/frontend/src/socket/SocketFacade.ts`