# FACEMASK PLAYBACK

`streams:PLAYBACK:buff` に保存された全画像を macOS Vision（Swift）で白抜きし、
Redis 上の `video` をマスク済みJPEGへ置き換える機能。

- Status: 実装済み
- 対象: `PLAYBACK` のみ（`chats` / `TIMELAPSE` / `RECORD AS` は対象外）
- 実行環境: macOS + Swift バイナリ + Node.js が同一Mac上

---

## 1. コマンド

```text
FACEMASK PLAYBACK
```

- `FACEMASK` 単体、`PLAYBACK` 以外の引数は usage を表示する。
- 実行はバックグラウンドで行い、コマンド入力はすぐ戻る。
- 実行中の再入力は `FACEMASK BUSY` を返す。
- 全件処理後、全端末へ `FACEMASK DONE` を送信する。
- 致命的エラー時は `FACEMASK ERROR <index> <code>` を送信し、`DONE` は送らない。

### 実行中の PLAYBACK ロック

`FACEMASK` 実行中は `PLAYBACK` 系の開始をすべて無効化する。

- `PLAYBACK`
- `PLAYBACK <client index>`
- `ALL PLAYBACK`
- `<n> PLAYBACK`
- `PA PLAYBACK`
- `PREVIOUS` / `+` 由来の再生
- `faceDetectScenario` などのシナリオからの再生
- `streamReqFromClient` の継続要求

コマンド入力に対してはメッセージを出さず、サーバーログだけに残す。
`STOP` / `STOP PLAYBACK` は許可する。`STOP` は音声・ストリームを止めるが、
`FACEMASK` ジョブ自体は継続する。

`CLEAR PLAYBACK` / `CLEAR BUFFER` / `CLEAR REDIS` / `INIT` は実行中ブロックする。
`CLEAR INDEX` はリストを縮めないため許可する。
HTTP の `POST /api/clear-buffer` も実行中は 409 `FACEMASK RUNNING` を返す。

---

## 2. 処理内容

1. `REMOVE_FACE_ENABLED` / `REMOVE_FACE_BIN` / `image --version` を検証する。
2. 再生中の `PLAYBACK` を `stopStream("PLAYBACK")` で停止する。
3. 実行開始時の `LLEN("PLAYBACK")` を取得する。
4. 0 から `LLEN - 1` まで順に処理する。
   - `LINDEX streams:PLAYBACK:buff <index>` で生JSONを取得
   - `faceMasked === true` ならスキップ
   - `video` が空ならスキップ
   - `video` が `data:image/jpeg;base64,` で始まらなければ停止
   - Base64部分を Swift `remove-faces image --stdio` へ渡す
   - 返ってきたBase64 JPEGにData URLプレフィックスを付け直す
   - `LSET` で `video` だけを置き換え、`faceMasked: true` を付ける
5. `FACEMASK DONE` を送信する。

`audio`、`bufferSize`、`duration`、`timestamp`、`recordIndex`、`recorderIndex`、`id`
などのフィールドは保持する。`streams:PLAYBACK:meta` は変更しない。
`LSET` でリスト長は変わらないため、metaとの位置対応は維持される。

### `faceMasked` マーカー

置換時に生JSONへ `faceMasked: true` を追加する。

- 再実行時は処理済みフレームをスキップする。
- 失敗したフレームはマーカーを付けないため、次回再試行される。
- 実行中に `RECORD` で追加されたフレームはマーカーがないため、次回の
  `FACEMASK PLAYBACK` で処理される。
- 強制的に再マスクするコマンドは用意していない。

---

## 3. エラー時の挙動

| 状況 | 挙動 |
| --- | --- |
| 1枚単位のマスク失敗（タイムアウト、デコード失敗など） | スキップして継続。最後に `FACEMASK DONE` |
| `video` が空 / 未定義 | スキップ |
| `video` が非JPEG Data URL | 停止して `FACEMASK ERROR <index> UNSUPPORTED_VIDEO` |
| JSON破損 | 停止して `FACEMASK ERROR <index> INVALID_JSON` |
| エントリがオブジェクトでない | 停止して `FACEMASK ERROR <index> INVALID_ENTRY` |
| `LINDEX` / `LSET` / `LLEN` の失敗 | 停止して `FACEMASK ERROR <index> REDIS_ERROR` |
| Swiftバイナリ無効・不在・プロトコル不一致 | 停止して `FACEMASK ERROR <code>` |
| 実行中の再入力 | `FACEMASK BUSY` |

1枚単位の失敗件数はコンソールに記録するが、画面には `FACEMASK DONE` のみを出す。
致命的エラー時は `FACEMASK DONE` を出さない。

---

## 4. 実行環境

### Swiftバイナリ

`removeFace` リポジトリの `feat/image-mode` ブランチでビルドした
`.build/remove-faces` を使用する。`main` には画像モードがない。

```bash
cd /path/to/removeFace
./remove-faces image --version
```

```json
{"platform":"macOS","name":"remove-faces-image","version":"0.2.0","protocolVersion":1,"architecture":"arm64"}
```

画像モードはVision / ImageIO / CoreGraphicsのみ使用し、ffmpegは不要。
動画モードは音声結合にffmpegを使用する。

### chat_dev の環境変数

```dotenv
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

- 実測: 1920×621 JPEG、顔2件で約2.1秒。
- `document/removeFaceImageMode.md` の記録: 2880×1864で約2.4秒。
- 逐次処理のため、N枚で約 `N × 2秒` かかる。
  - 100枚: 約3〜4分
  - 1000枚: 約35〜40分
- 実行中は `PLAYBACK` を停止するため、その間は再生できない。
- `REMOVE_FACE_CONCURRENCY` を増やしても、`FACEMASK` 自体は逐次実行する。
  並列化する場合は別途ジョブ側の変更が必要。
- 実行中にサーバーが再起動すると、途中までマスクされた状態で止まる。
  再実行すると `faceMasked` 済みをスキップして再開できる。

---

## 6. 制限・注意

- Visionの検出限界により、横顔・極小顔・マスク着用などは白抜きできない
  可能性がある。100%の検出は保証できない。
- 元画像は置き換えられるため、失敗時に戻せない。バックアップは作成しない。
- 非JPEGやJSON破損があると、その時点で停止する。該当エントリを修正して
  再実行する必要がある。
- `Express.json()` の100KB上限は変更していない。HTTP APIは提供しない。
- `FACEMASK` は `FACEDETECT`（ブラウザのface-api.js）とは独立している。
- 実行中に `RECORD` / `RECORD AS` で追加されたフレームは今回の対象外。
  次回の `FACEMASK PLAYBACK` で処理される。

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
    state.ts
    playback.ts
    command.ts
    index.ts
  redis/streamsRedis.ts          # getRaw / setMaskedVideo
  cmd/receiveEnter.ts             # FACEMASK / PLAYBACK / INIT
  cmd/splitSpace/index.ts         # FACEMASK コマンド、PLAYBACK/CLEAR ガード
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
  faceMask/
  cmd/execStreamPreparation.test.ts
  cmd/receiveEnter.test.ts
  cmd/splitSpace/splitSpace.test.ts
  stream/execStreamPlayback.test.ts
```

---

## 8. 制約・今後の候補

- `FACEMASK STOP` によるキャンセルは未実装。中断する場合はサーバー再起動。
- 元画像のバックアップ、別ストリーム（`PLAYBACK_MASKED`）への出力は未実装。
- `FACEMASK PLAYBACK FORCE` による強制再マスクは未実装。
- 並列処理、進捗の画面表示は未実装（コンソールログのみ）。
