# face-mask sidecar

Linux向けの顔検出・白抜きsidecar。`RECORD` のPLAYBACK JPEGを入力し、
MediaPipe Face Landmarkerで顔領域を検出して白で塗りつぶす。

`mediapipe==0.10.18` に固定している。0.10.35 は Linux arm64 向けwheelが
存在しないため、Apple Silicon の Docker でもビルドできるバージョンに合わせた。
Linux x86_64 でも同じイメージを使用できる。

個人識別は行わない。画像は保存しない。

## Build

```bash
docker build -t face-mask-sidecar ./services/face-mask
```

## Test

```bash
docker run --rm -v "$(pwd)/services/face-mask:/app" -w /app face-mask-sidecar \
  python -m unittest discover -s test -v
```

リポジトリルートから `pnpm test:face-mask` でも実行できる（`face-mask-sidecar` イメージのビルドが必要）。

## Run

```bash
docker run --rm \
  -p 127.0.0.1:8091:8091 \
  --name face-mask-sidecar \
  face-mask-sidecar
```

ホストのNode.jsから `http://127.0.0.1:8091` で接続する。
コンテナを公開ネットワークに出さないこと。

`FACEMASK_SIDECAR_TOKEN` を設定した場合は、`/v1/mask` に
`Authorization: Bearer <token>` が必要になる。

## Health

```bash
curl -s http://127.0.0.1:8091/health
```

## Request

```bash
curl -s http://127.0.0.1:8091/v1/mask \
  -H 'Content-Type: application/json' \
  -d '{
    "protocolVersion": 1,
    "requestId": "sample-1",
    "image": {
      "mimeType": "image/jpeg",
      "base64": "<base64 without data URL prefix>"
    },
    "rotation": 0,
    "options": {
      "upperArchInset": 0.20,
      "jpegQuality": 90,
      "detectOnly": false,
      "wireframe": true
    }
  }'
```

- `rotation`: `0` / `90` / `270`。元画像に適用する時計回りの補正角。
- 顔0件: `facesDetected: 0`, `masked: false`。`image` は返らない。
- `detectOnly: true`: 白抜きせず顔数のみ返す。回転の自動判定用。
- `wireframe: true`: 白抜き後に face-api.js 風の68点ワイヤーフレームを描く。
  既定 `false`。線は水色、点はマゼンタ（face-api.js の既定色）。
  眉毛・顎が隠れないよう、白マスク内側へのクリップは行わない。
- 出力は元の向き・元の寸法のJPEG品質90（既定）。
- `/health` の `wireframe: true` はワイヤーフレーム対応を示す。

## スパイク結果（2026-12-12）

現行Redisの640×360 JPEGで確認。

- 30フレーム（recordIndex 8）: 平均19.9ms/フレーム、合計598.5ms
- 720p: 約20〜37ms/フレーム
- 0度・90度・270度、顔0件、2顔を確認
- `FACEMASK_MIN_CONFIDENCE=0.5` で30フレームすべて1顔検出
- `0.35` では1フレームで2顔検出（誤検出）
- `upperArchInset=0.12` は額を広く覆う。0.2の方が眉上に近い
- 出力は元の向き・元の寸法を維持
- Dockerイメージサイズは約1.1GB

## 現在の制約

- 1プロセス・1ワーカー。推論は `threading.Lock` で直列化する。
- `maxFaces` と最低信頼度は環境変数で起動時に固定する。
  - `FACEMASK_MAX_FACES`（既定8）
  - `FACEMASK_MIN_CONFIDENCE`（既定0.5）
- 入力上限: Base64 28MiB、16MP。
- モデル: `face_landmarker.task`（Apache-2.0、SHA-256固定）
