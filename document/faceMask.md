# FACEMASK（PLAYBACK / TIMELAPSE / UPLOAD）

`PLAYBACK` / `TIMELAPSE`、または `UPLOAD` / `RECORD AS` で追加されたストリームの
全画像を白抜きし、Redis 上の `video` をマスク済みJPEGへ置き換える機能。

画像処理プロバイダは `FACEMASK_PROVIDER` で選択する。

- `sidecar`（既定）: Linux向け Python + MediaPipe sidecar
- `swift`: macOS Vision の `remove-faces` バイナリ

- Status: 実装済み
- 対象: `PLAYBACK` / `TIMELAPSE` / `UPLOAD`・`RECORD AS` で追加されたストリーム
- 対象外: `CHAT` / `INTERNET` / 存在しないストリーム
- 実行環境: Linux sidecar（Docker）または macOS + Swift

---

## 1. コマンド

```text
FACEMASK PLAYBACK
FACEMASK TIMELAPSE
FACEMASK <UPLOAD/RECORD AS のストリーム名>
```

- `FACEMASK` 単体、または引数過多は usage を表示する。
- ストリーム名は1トークンで指定する。
- `streamList` に存在し、Redis の `streams:keys` に登録されている
  再生可能ストリームだけを対象にする。
- 存在しないストリーム、`CHAT`、`INTERNET` は
  `FACEMASK ERROR INVALID_STREAM` を返す。
- 音声のみのUPLOADストリームは全フレームの `video` が空なので、
  スキップして `FACEMASK DONE` になる。
- 実行はバックグラウンドで行い、コマンド入力はすぐ戻る。
- 実行中の再入力は `FACEMASK BUSY` を返す。
- 全件処理後、全端末へ `FACEMASK DONE` を送信する。
- 致命的エラー時は `FACEMASK ERROR <index> <code>` を送信し、`DONE` は送らない。

### 実行中の対象ストリームロック

`FACEMASK <stream>` 実行中は、そのストリームの再生開始を無効化する。

対象ストリームの再生コマンド:

- `PLAYBACK` / `TIMELAPSE` / `<UPLOAD名>`
- `PLAYBACK <client index>` / `TIMELAPSE <client index>`
- `ALL PLAYBACK` / `ALL TIMELAPSE` / `ALL <UPLOAD名>`
- `<n> PLAYBACK` / `<n> TIMELAPSE` / `<n> <UPLOAD名>`
- `PA PLAYBACK` / `PA TIMELAPSE` / `PA <UPLOAD名>`
- `PREVIOUS` / `+` 由来の再生
- `faceDetectScenario` などのシナリオからの再生
- `streamReqFromClient` の継続要求

`TIMELAPSE TRUE` / `FALSE` / `ON` / `OFF` / `GET` / `FETCH` は録画制御なので
`FACEMASK TIMELAPSE` 実行中でも許可する。

`UPLOAD <実行中のストリーム名>` はRedisキーを丸ごと差し替えるため、
`FACEMASK` 実行中はブロックする。別ストリームのUPLOADは許可する。

逆に、同じストリームのUPLOADが進行中の場合は `FACEMASK` を開始しない。
UPLOAD開始時にストリーム名をプロセス内へ記録し、完了時に解除する。
`FACEMASK` 実行時に対象がUPLOAD中なら
`FACEMASK ERROR UPLOAD_IN_PROGRESS` を返す。

コマンド入力に対してはメッセージを出さず、サーバーログだけに残す。
`STOP` / `STOP PLAYBACK` / `STOP TIMELAPSE` は許可する。`STOP` は音声・ストリームを
止めるが、`FACEMASK` ジョブ自体は継続する。

`CLEAR PLAYBACK` / `CLEAR TIMELAPSE`（実行中の対象） / `CLEAR BUFFER` /
`CLEAR REDIS` / `INIT` は実行中ブロックする。`CLEAR INDEX` はリストを縮めないため許可する。
HTTP の `POST /api/clear-buffer` も実行中は 409 `FACEMASK RUNNING` を返す。

---

## 2. 処理内容

1. 選択されたプロバイダの準備状態を検証する。
   - `sidecar`: `/health` と `protocolVersion` を確認
   - `swift`: `REMOVE_FACE_ENABLED` / `REMOVE_FACE_BIN` / `image --version` を確認
2. 対象ストリームがUPLOAD中でないか確認する。
3. 対象ストリームが `streamList` と `streams:keys` に存在するか確認する。
4. 再生中の対象ストリームを `stopStream(<target>)` で停止する。
5. 実行開始時の `LLEN(<target>)` を取得する。
6. 0 から `LLEN - 1` まで順に処理する。
   - `LINDEX streams:<target>:buff <index>` で生JSONを取得
   - `faceMasked === true`、または `faceMaskStatus` が `masked` / `no_face` ならスキップ
   - `video` が空ならスキップ
   - `video` が `data:image/jpeg;base64,` で始まらなければ停止
   - Base64部分を選択プロバイダへ渡す
   - 顔あり: 返ってきたBase64 JPEGにData URLプレフィックスを付け直し、
     `video` を置き換え、`faceMaskStatus: "masked"` を付ける
   - 顔0件: `video` は変更せず、`faceMaskStatus: "no_face"` を付ける
7. `FACEMASK DONE` を送信する。

`audio`、`bufferSize`、`duration`、`timestamp`、`recordIndex`、`recorderIndex`、`id`
などのフィールドは保持する。`streams:<target>:meta` は変更しない。
`LSET` でリスト長は変わらないため、metaとの位置対応は維持される。

### プロバイダ

| プロバイダ | 実装 | 既定 | 特徴 |
| --- | --- | --- | --- |
| `sidecar` | Python 3.12 + MediaPipe Face Landmarker + OpenCV | **はい** | 640×360で約20ms/枚。常駐プロセス。小さな顔は弱い |
| `swift` | macOS Vision + `remove-faces image --stdio` | いいえ | タイル走査で小さな顔に強い。1枚1プロセスで遅い |

### `faceMasked` / `faceMaskStatus` マーカー

処理済みの生JSONへ次を追加する。

```json
{
  "faceMasked": true,
  "faceMaskStatus": "masked"   // または "no_face"
}
```

- 再実行時は `faceMasked === true` または `faceMaskStatus` が
  `masked` / `no_face` のフレームをスキップする。
- 失敗したフレームはマーカーを付けないため、次回再試行される。
- 実行中に `RECORD` / `TIMELAPSE TRUE` で追加されたフレームはマーカーがないため、
  次回の `FACEMASK` で処理される。
- 強制的に再マスクするコマンドは用意していない。

---

## 3. エラー時の挙動

| 状況 | 挙動 |
| --- | --- |
| 1枚単位のマスク失敗（タイムアウト、デコード失敗など） | スキップして継続。最後に `FACEMASK DONE` |
| 顔検出されたがマスク画像が返らない | スキップして継続。マーカーを付けず次回再試行 |
| 顔0件 | 画像を変更せず `faceMaskStatus: "no_face"` を記録 |
| `video` が空 / 未定義 | スキップ |
| `video` が非JPEG Data URL | 停止して `FACEMASK ERROR <index> UNSUPPORTED_VIDEO` |
| JSON破損 | 停止して `FACEMASK ERROR <index> INVALID_JSON` |
| エントリがオブジェクトでない | 停止して `FACEMASK ERROR <index> INVALID_ENTRY` |
| `LINDEX` / `LSET` / `LLEN` の失敗 | 停止して `FACEMASK ERROR <index> REDIS_ERROR` |
| Swiftバイナリ無効・不在・プロトコル不一致 | 停止して `FACEMASK ERROR <code>` |
| sidecar 不達・401・protocol不一致 | 停止して `FACEMASK ERROR <code>` |
| 対象ストリームが存在しない / `CHAT` / `INTERNET` | 停止して `FACEMASK ERROR INVALID_STREAM` |
| 対象ストリームがUPLOAD中 | 停止して `FACEMASK ERROR UPLOAD_IN_PROGRESS` |
| 実行中の再入力 | `FACEMASK BUSY` |

1枚単位の失敗件数はコンソールに記録するが、画面には `FACEMASK DONE` のみを出す。
致命的エラー時は `FACEMASK DONE` を出さない。

---

## 4. 実行環境

### プロバイダ選択

```dotenv
# 既定。Linux向け MediaPipe sidecar
FACEMASK_PROVIDER=sidecar

# macOS Vision の remove-faces を使う場合
# FACEMASK_PROVIDER=swift
```

不正な値は `sidecar` にフォールバックする。

### sidecar（既定）

`services/face-mask/` の Python 3.12 + MediaPipe + OpenCV を Docker で起動する。

```bash
docker compose -f docker/docker-compose.yml up -d face-mask
curl -s http://127.0.0.1:8091/health
```

```dotenv
FACE_MASK_SIDECAR_URL=http://127.0.0.1:8091
# 任意。sidecar 側と同じ値を設定する
# FACE_MASK_SIDECAR_TOKEN=change-me
FACE_MASK_TIMEOUT_MS=10000
FACE_MASK_JPEG_QUALITY=90
FACE_MASK_UPPER_ARCH_INSET=0.20
```

- sidecar は `127.0.0.1:8091` のみで待ち受ける。公開しない。
- `FACE_MASK_SIDECAR_TOKEN` を設定する場合は、`docker/.env` の
  `FACE_MASK_SIDECAR_TOKEN` と backend の `.env` を同じ値にする。
- `FACE_MASK_MIN_CONFIDENCE` / `FACE_MASK_MAX_FACES` は sidecar の
  起動時設定。backend ではなく `docker/.env` または Compose で指定する。
- sidecar のモデルは Docker ビルド時に取得し、SHA-256 を検証する。
- Dockerイメージサイズは約1.1GB。

### Swift（任意）

`removeFace` リポジトリの `feat/image-mode` ブランチでビルドした
`.build/remove-faces` を使用する。`main` には画像モードがない。

```bash
cd /path/to/removeFace
./remove-faces image --version
```

```json
{"platform":"macOS","name":"remove-faces-image","version":"0.2.0","protocolVersion":1,"architecture":"arm64"}
```

```dotenv
FACEMASK_PROVIDER=swift
REMOVE_FACE_ENABLED=true
REMOVE_FACE_BIN=/path/to/removeFace/.build/remove-faces
```

任意:

```dotenv
REMOVE_FACE_TIMEOUT_MS=60000
REMOVE_FACE_MAX_INPUT_BYTES=33554432
REMOVE_FACE_MAX_BASE64_BYTES=29360128
REMOVE_FACE_MAX_RESPONSE_BYTES=37748736
REMOVE_FACE_CONCURRENCY=1
REMOVE_FACE_MAX_QUEUE=4
REMOVE_FACE_PROTOCOL_VERSION=1
```

- `REMOVE_FACE_BIN` はラッパーの `remove-faces` ではなく、ビルド済みの
  `.build/remove-faces` を指定する。ラッパーを指定すると初回の
  `image --version` でSwiftビルドが走り、5秒のプローブタイムアウトを
  超える可能性がある。
- NodeとSwiftは同一Mac上で動かす。Docker内のNodeからはSwiftバイナリへ
  アクセスできないため、バックエンドはホストで動かす。
- macOS以外では `UNSUPPORTED_PLATFORM` になる。

---

## 5. 性能

| 解像度 | sidecar（MediaPipe） | Swift（Vision + タイル走査） |
| --- | --- | --- |
| 640×360 | 平均約20ms/枚（30枚で約0.6秒） | 約147〜178ms/枚 |
| 1280×720 | 約20〜37ms/枚 | 約279〜317ms/枚 |
| 1920×621 | 未実測（単一パスで数十msと推定） | 約2.1秒/枚 |
| 2880×1864 | 未実測 | 約2.4秒/枚 |

- sidecar は常駐プロセスでモデルを1回だけロードし、1画像につき1回推論する。
- Swift は1画像ごとに子プロセスを起動し、全体＋粗＋細＋極小タイルを走査する。
- 逐次処理のため、N枚で約 `N × 1枚あたり時間` かかる。
  - sidecar 640×360: 1000枚で約20秒
  - Swift 640×360: 1000枚で約2.7分
  - Swift 1920×621: 1000枚で約35分
- 実行中は対象ストリームを停止するため、その間は対象ストリームを再生できない。
- `REMOVE_FACE_CONCURRENCY` を増やしても、`FACEMASK` 自体は逐次実行する。
  並列化する場合は別途ジョブ側の変更が必要。
- 実行中にサーバーが再起動すると、途中までマスクされた状態で止まる。
  再実行すると `faceMasked` / `faceMaskStatus` 済みをスキップして再開できる。

---

## 6. 制限・注意

- 検出限界により、横顔・極小顔・マスク着用などは白抜きできない
  可能性がある。100%の検出は保証できない。
- sidecar は MediaPipe BlazeFace short-range の単一パスのため、
  Swift のタイル走査より小さな顔を見逃す可能性がある。
- 元画像は置き換えられるため、失敗時に戻せない。バックアップは作成しない。
- 非JPEGやJSON破損があると、その時点で停止する。該当エントリを修正して
  再実行する必要がある。
- `Express.json()` の100KB上限は変更していない。HTTP APIは提供しない。
- `FACEMASK` は `FACEDETECT`（ブラウザのface-api.js）とは独立している。
- 実行中に `RECORD AS` / `TIMELAPSE TRUE` で追加されたフレームは今回の対象外。
  次回の `FACEMASK` で処理される。
- 実行中のストリームへの `UPLOAD` はRedisキーを差し替えるためブロックする。
  UPLOAD中のストリームへの `FACEMASK` も `UPLOAD_IN_PROGRESS` で拒否する。
  通常は `UPLOADED` 表示後に実行する。
- 同じストリームの二重UPLOADは `UPLOAD <stream>: ALREADY UPLOADING` で拒否する。
- ストリーム名は1トークンで指定する。空白を含む名前は指定できない
  （`UPLOAD` コマンドも1トークンのファイル名を前提にしている）。

---

## 7. 実装ファイル

```text
packages/backend/src/
  removeFaceImage/
    config.ts
    errors.ts
    types.ts
    spawnClient.ts
    service.ts
    index.ts
  faceMask/
    config.ts                   # FACEMASK_PROVIDER / sidecar設定
    provider.ts                 # swift / sidecar の切替
    sidecarClient.ts            # /v1/mask HTTPクライアント
    types.ts                    # FaceMaskTargetStream（任意のストリーム名）
    state.ts                    # 実行中ストリーム
    playback.ts                 # 対象ストリームの全画像を処理
    command.ts                  # FACEMASKコマンド
    index.ts
  redis/streamsRedis.ts          # getRaw / setMaskedVideo
  stream/uploadModule/uploadState.ts # UPLOAD中ストリームの記録
  cmd/receiveEnter.ts             # FACEMASK / 対象ストリーム / INIT
  cmd/splitSpace/index.ts         # FACEMASK コマンド、対象ストリーム/CLEAR/UPLOAD ガード
  cmd/splitSpace/splitPlaybackWithIndex.ts
  cmd/execStreamPreparation.ts
  stream/execStream.ts
  cmd/splitPlus.ts
  cmd/splitSpace/splitPaTarget.ts
```

テスト:

```text
packages/backend/test/
  removeFaceImage/
  faceMask/                      # playback / command / config / provider / sidecarClient
  cmd/execStreamPreparation.test.ts
  cmd/receiveEnter.test.ts
  cmd/splitSpace/splitSpace.test.ts
  stream/execStreamPlayback.test.ts
services/face-mask/test/         # Python geometry tests
```

---

## 8. 制約・今後の候補

- `FACEMASK STOP` によるキャンセルは未実装。中断する場合はサーバー再起動。
- 元画像のバックアップ、別ストリーム（`PLAYBACK_MASKED`）への出力は未実装。
- `FACEMASK PLAYBACK FORCE` による強制再マスクは未実装。
- 並列処理、進捗の画面表示は未実装（コンソールログのみ）。
