# removeFace 画像モード / chat_dev 連携設計

- Status: **Implemented（実装済み・未コミット）**
- Date: 2026-11-28
- 対象:
  - `removeFace`（Swift / macOS Vision）
  - `chat_dev`（Node.js / TypeScript バックエンド）
- 関連ドキュメント: [`document/faceDetect.md`](faceDetect.md)
- この文書は設計と実装状況をまとめたものである。

---

## 0. 実装状況

2026-11-28 時点で、本設計に基づく実装とテストを完了した（未コミット）。

### 実装ファイル

- Swift: `removeFace/remove_faces.swift`
  - `image` サブコマンド
  - JSON stdin/stdout プロトコル
  - JPEGデコード・Vision検出・白抜き・JPEG再エンコード
  - 既存の動画モードは維持
- Node:
  - `packages/backend/src/removeFaceImage/config.ts`
  - `packages/backend/src/removeFaceImage/errors.ts`
  - `packages/backend/src/removeFaceImage/types.ts`
  - `packages/backend/src/removeFaceImage/spawnClient.ts`
  - `packages/backend/src/removeFaceImage/snapshotRepository.ts`
  - `packages/backend/src/removeFaceImage/service.ts`
  - `packages/backend/src/removeFaceImage/faceMaskRoute.ts`
  - `packages/backend/src/removeFaceImage/index.ts`
  - `packages/backend/src/app.ts` に `POST /api/face-mask`
  - `packages/backend/src/redis/streamsRedis.ts` に `chatsRedis.peekLatest()`
- テスト:
  - `packages/backend/test/removeFaceImage/`

### 確認結果

- Swift画像モード: 2880×1864 JPEGで2名を白抜き。処理時間 約2.4秒。
- 顔0件の画像: `ok:true` / `facesDetected:0` でJPEGを返す。
- Swiftエラー: 不正JSON、JPEG以外、プロトコル不一致を確認。
- Nodeサービス + 実Swift: 2名検出、2458ms、約417KBのJPEGを返す。
- 新規Vitest 14件が成功。既存バックエンドテストを含めて全件成功。
- 既存動画モード: 1秒・36フレームのH.264/AAC出力を確認。
- TypeScript型チェック成功。
- `Express.json()` の100KB上限は変更していない。

### 有効化

`chat_dev/.env` に以下を設定する。

```dotenv
REMOVE_FACE_ENABLED=true
REMOVE_FACE_BIN=/Users/knd/removeFace/.build/remove-faces
```

SwiftとNode.jsは同一Mac上で動かす。`REMOVE_FACE_ENABLED` の既定値は `false` のため、未設定時は503を返す。

### 未実装・残課題

- HTTPエンドポイントの認証・レート制限（現状はサービス内の同時実行数と待ち行列のみ）
- `chats` がFIFOで再生に消費される場合の安定した最新スナップショット
- 本番バイナリの配置・署名・公証
- 36MBのJSONレスポンスに対するnginx/クライアント側の上限確認

---

## 1. 目的と確定要件

Swift の既存顔検出・白抜き処理に **静止画モード** を追加し、同一Mac上の Node.js バックエンドから呼び出せるようにする。

今回確定した要件:

| 項目 | 決定 |
| --- | --- |
| 入力元 | バックエンドが Redis に保存している Base64 JPEG を使う |
| Redis の読み出し元 | `chats` リストの最新エントリの `video` フィールド |
| スナップショットの元 | ブラウザのWebカメラ映像を `toBase64()` でJPEG Data URL化したもの |
| Node → Swift | 同一Mac上の子プロセス。HTTP通信にはしない |
| Node → Swift の入力 | 標準入力の JSON。画像はBase64 |
| Swift → Node の出力 | 標準出力の JSON。画像はBase64 JPEG |
| 外部API | `POST /api/face-mask` |
| HTTP リクエスト本文 | 画像を含めない。処理開始のトリガーだけ |
| HTTP レスポンス | JSON + Base64 JPEG |
| 出力形式 | JPEG のみ |
| 実行環境 | macOS。Node.jsとSwiftは同一Mac上 |
| 既存 FACEDETECT | 現状のまま。新機能とは完全に別 |

### 対象外

- 動画の画像列処理
- リアルタイム動画フレームのストリーミング
- PNG / HEIC 出力
- クラウドAPI
- 既存 `face-api.js` / `FACEDETECT` の置き換え
- Linux / Windows 対応

---

## 2. 重要な設計判断

### 2.1 Express のリクエスト上限は変更しない

今回のHTTP POSTは **画像をリクエスト本文に含めない**。NodeがRedisから画像を読み、Swiftへ渡す。

そのため、現在の `app.use(Express.json())`（デフォルト100KB）はそのまま使える。`Express.json()` の上限は**リクエスト本文**に適用されるもので、JPEG Base64を含む**レスポンス**には適用されない。

- POST本文: 空、または小さなオプションのみ
- レスポンス: 最大36MB程度のJSON
- Expressのリクエスト上限変更: **不要**
- 将来、クライアントからBase64画像を本文で受け取る仕様にする場合のみ、専用ルートに32MB程度のパーサーを設定する

レスポンスが大きいことによるNodeのメモリ使用量、リバースプロキシのバッファリング、クライアント側のJSONパース負荷は別途制限する。

### 2.2 `chats` の最新エントリを使う

現在のWebカメラJPEGは、フロントの `toBase64()` が生成し、`chats` リストへ `RPUSH` される。

- 保存形式: `buffStateType` のJSON
- 画像フィールド: `video`
- 値の形式: `data:image/jpeg;base64,...`
- 最新エントリ: `LINDEX chats -1`

Nodeは `video` からData URLプレフィックスを除去し、Base64部分だけをSwiftへ渡す。

`chats` はFIFOで、`execChat()` が `LPOP chats` を行う。処理開始時に最新フレームが既に取り出されている場合は、`SNAPSHOT_NOT_FOUND` を返す。恒久的な最新スナップショットが必要になった場合は、専用キーへ保存する方式を追加する。

### 2.3 既存FACEDETECTとは分離する

既存の `FACEDETECT` はブラウザ側の `face-api.js` が顔の有無・正面度を判定し、`faceDetectFromClient` で `{x,width,height}` を送る機能である。画像の白抜きは行わない。

新機能は:

- `POST /api/face-mask`
- `chats` の画像をサーバー側で処理
- Swiftで白抜き
- `FACEDETECT` のシナリオや状態を変更しない

`faceDetectFromClient` に画像を追加したり、新機能から `faceDetectScenario` を起動したりしてはならない。

---

## 3. 全体アーキテクチャ

```
Webカメラ
  │
  │ toBase64() : data:image/jpeg;base64,...
  ▼
ブラウザ
  │ chatFromClient / workletBufferFromClient
  ▼
Node.js バックエンド
  │
  ├─ chatsRedis.push()
  │     └─ Redis: RPUSH chats <JSON { video: "data:image/jpeg;base64,..." }>
  │
  └─ POST /api/face-mask
        │
        ├─ Redis: LINDEX chats -1
        ├─ video から Data URL プレフィックスを除去
        │
        ▼
  RemoveFaceImageService
        │ stdin: JSON { image.base64, ... }
        ▼
  remove-faces image --stdio
        │ macOS Vision
        │ 顔検出・輪郭・白塗り
        │ JPEG再エンコード
        ▼
  JSON { image.base64: "...", mimeType: "image/jpeg" }
        │
        ▼
  HTTP 200 JSON
```

既存の `FACEDETECT` の流れ:

```
ブラウザ face-api.js
  -> faceDetectFromClient {x,width,height}
  -> faceDetectScenario
```

新機能とは独立している。

---

## 4. HTTP API 設計

### 4.1 エンドポイント

```http
POST /api/face-mask
```

- 画像はリクエスト本文に含めない
- 画像はNodeがRedisから取得する
- 認証・アクセス制御は既存のHTTPサーバーの方針に従う
- 新たに無認証の公開エンドポイントを追加しない

### 4.2 リクエスト

本文は不要。将来の拡張用に空のJSON `{}` を許容する。

オプションを付ける場合の例:

```json
{
  "requestId": "任意。省略時はサーバーが生成"
}
```

ただし、v1では画像・Redisキー・出力先パス・バイナリパスをクライアントから受け取らない。

- Redisキーはサーバー固定（`chats`）
- Swiftバイナリパスは環境変数固定
- 出力は常にJPEG

### 4.3 成功レスポンス

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
```

```json
{
  "ok": true,
  "requestId": "7f0f5aa4-5c1d-4c8d-a9d6-4fb96e9f2f31",
  "image": {
    "mimeType": "image/jpeg",
    "base64": "/9j/4AAQSkZJRgABAQ...",
    "width": 1280,
    "height": 720
  },
  "facesDetected": 2,
  "processingMs": 1840,
  "snapshotTimestamp": 1764300000000
}
```

- 顔が0件でも200を返す。`facesDetected: 0` とし、再エンコードしたJPEGを返す。
- `snapshotTimestamp` は `chats` エントリの `timestamp`。
- `image.base64` はData URLプレフィックスを含まない。
- `processingMs` はSwiftの処理時間。NodeのRedis読み出し・HTTP処理を含む総時間が必要なら `totalMs` を別途追加する。

### 4.4 エラーレスポンス

```json
{
  "ok": false,
  "requestId": "7f0f5aa4-5c1d-4c8d-a9d6-4fb96e9f2f31",
  "error": {
    "code": "SNAPSHOT_NOT_FOUND",
    "message": "no snapshot was found in Redis"
  }
}
```

| HTTP | コード | 意味 |
| --- | --- | --- |
| 400 | `INVALID_REQUEST` | リクエスト形式が不正 |
| 409 | `SNAPSHOT_NOT_FOUND` | `chats` が空、または `video` がない |
| 413 | `SNAPSHOT_TOO_LARGE` | 画像Base64が上限超過 |
| 422 | `SNAPSHOT_INVALID` | JPEG Data URLでない、画像が壊れている |
| 503 | `SERVICE_DISABLED` | macOS以外、または機能が無効 |
| 503 | `BUSY` | 同時実行数・待ち行列の上限超過 |
| 504 | `PROCESS_TIMEOUT` | Swiftの処理がタイムアウト |
| 500 | `INTERNAL_ERROR` | 想定外のエラー |

エラーメッセージにRedisの生データ、Base64、子プロセスのstderr全体を含めない。

### 4.5 Express 設定

既存のグローバル設定を維持する。

```ts
app.use(Express.json());
```

今回のPOST本文には画像を含めないため、この上限を32MBなどへ変更する必要はない。変更すると、画像を送らない他のAPIまで巨大なJSONを受け付けることになり、DoS耐性が下がる。

新エンドポイントは次のように小さな本文だけを扱う。

```ts
app.post("/api/face-mask", async (req, res) => {
  // 1. 機能の有効性を確認
  // 2. Redisの最新チャットを取得
  // 3. video の Data URL を検証・Base64抽出
  // 4. RemoveFaceImageService.maskImage()
  // 5. JSONで返す
});
```

レスポンスは最大36MB程度になるため、以下を別途確認する。

- Nodeのメモリ上限
- nginxなどリバースプロキシの `proxy_buffer_size` / `proxy_buffers` / タイムアウト
- クライアント側のJSONパースとメモリ
- 必要に応じたレスポンス圧縮（JPEG Base64は圧縮効果が低い）

---

## 5. Redis スナップショット取得設計

### 5.1 取得元

`packages/backend/src/redis/streamsRedis.ts` の `chatsRedis` に、最新エントリを取得する読み取り専用メソッドを追加する。

```ts
async peekLatest(): Promise<buffStateType | null> {
  const raw = await redis.lindex("chats", -1);
  return raw !== null ? deserializeChat(raw) : null;
}
```

- `RPUSH` されているため、`-1` が最新。
- 取得しても `LPOP` しない。
- 既存の `get(index)` と同様に `deserializeChat` を使う。
- `shift()` と競合する可能性はあるが、読み出した文字列はNode側で保持できる。

### 5.2 画像の検証

Node側で行うこと:

1. `chats` が空でないこと
2. `video` が空でないこと
3. `data:image/jpeg;base64,` で始まること
4. Base64部分の長さが上限以下であること
5. Base64としてデコード可能であること（厳密な画像デコードはSwiftに任せる）

不正な場合は `SNAPSHOT_INVALID` を返す。PNGなどJPEG以外のData URLはv1では受け付けない。元の `toBase64()` がJPEGを生成しているため、通常はこの条件を満たす。

### 5.3 Data URL の除去

```text
入力: data:image/jpeg;base64,/9j/4AAQ...
出力: /9j/4AAQ...
```

Swiftの画像モードはData URLを受け付けない。Nodeが必ずプレフィックスを除去する。

### 5.4 競合と信頼性

`chats` は再生用のFIFOであり、最新フレームが `execChat()` に取り出されることがある。

- 取得時点で空なら409
- 取得後に取り出されても、取得済みの文字列は処理できる
- より確実な「最新スナップショット」が必要なら、カメラフレーム保存時に専用キー（例: `snapshot:latest`）へも書き込む方式を将来追加する

v1では既存の `chats` を唯一の取得元とする。

---

## 6. Swift CLI 契約

### 6.1 コマンド

```text
remove-faces image --stdio
```

既存の動画モードは変更しない。

```text
remove-faces <input.mov> [options]   # 既存
remove-faces image --stdio            # 新規
```

### 6.2 バージョン確認

```text
remove-faces image --version
```

```json
{
  "name": "remove-faces-image",
  "version": "0.2.0",
  "protocolVersion": 1,
  "platform": "macOS",
  "architecture": "arm64"
}
```

Nodeは初回リクエスト時にこのコマンドを実行し、`protocolVersion` を確認する。

### 6.3 終了コード

| コード | 意味 |
| --- | --- |
| `0` | JSONレスポンスを返した（`ok:false` を含む） |
| `2` | 引数・起動方法の誤り |
| `70` | JSONを返せない内部例外・クラッシュ |

通常の入力エラーは終了コード0で `ok:false` のJSONを返す。Nodeは終了コードとJSONの両方を検証する。

### 6.4 入力 JSON

```json
{
  "protocolVersion": 1,
  "requestId": "7f0f5aa4-5c1d-4c8d-a9d6-4fb96e9f2f31",
  "image": {
    "mimeType": "image/jpeg",
    "base64": "/9j/4AAQSkZJRgABAQ..."
  },
  "options": {
    "minConfidence": 0.45
  }
}
```

| フィールド | 必須 | 内容 |
| --- | --- | --- |
| `protocolVersion` | 必須 | `1` |
| `requestId` | 必須 | 1〜128文字。Nodeが生成 |
| `image.mimeType` | 必須 | v1では `image/jpeg` のみ |
| `image.base64` | 必須 | 標準Base64。Data URL不可 |
| `options.minConfidence` | 任意 | `0.0`〜`1.0`。既定 `0.45` |

v1では `outputFormat`、`jpegQuality`、`includeFaces` は受け付けない。出力は常にJPEG品質0.9、顔矩形は返さない。

### 6.5 成功レスポンス

```json
{
  "protocolVersion": 1,
  "requestId": "7f0f5aa4-5c1d-4c8d-a9d6-4fb96e9f2f31",
  "ok": true,
  "image": {
    "mimeType": "image/jpeg",
    "base64": "/9j/4AAQSkZJRgABAQ...",
    "width": 1280,
    "height": 720
  },
  "facesDetected": 2,
  "processingMs": 1840,
  "warnings": []
}
```

- 顔0件でも成功。
- 元画像を再エンコードして返す。
- `facesDetected` は白塗り対象のユニーク顔数。
- EXIF/GPSなどのメタデータは出力しない。

### 6.6 エラーレスポンス

```json
{
  "protocolVersion": 1,
  "requestId": "7f0f5aa4-5c1d-4c8d-a9d6-4fb96e9f2f31",
  "ok": false,
  "error": {
    "code": "DECODE_FAILED",
    "message": "failed to decode the JPEG image"
  }
}
```

| コード | 意味 |
| --- | --- |
| `BAD_JSON` | 標準入力のJSONが不正 |
| `INVALID_REQUEST` | 必須項目不足、型不正 |
| `UNSUPPORTED_PROTOCOL_VERSION` | プロトコル不一致 |
| `UNSUPPORTED_MIME_TYPE` | JPEG以外 |
| `INPUT_TOO_LARGE` | JSON / Base64が上限超過 |
| `IMAGE_TOO_LARGE` | デコード後の画素数超過 |
| `DECODE_FAILED` | JPEGデコード失敗 |
| `ENCODE_FAILED` | JPEGエンコード失敗 |
| `INTERNAL_ERROR` | その他の失敗 |

### 6.7 サイズ・リソース上限

| 上限 | 初期値 |
| --- | --- |
| 入力JSON全体 | 32 MiB |
| Base64の長さ | 28 MiB |
| デコード後の画像 | 20 MiB |
| 画素数 | 16,000,000 |
| 出力JSON全体 | 36 MiB |
| Nodeタイムアウト | 60秒 |
| 同時実行数 | 1 |

写真の12MP（4032×3024）は16MP以内に収まる。上限はNodeとSwiftで同じ値を設定する。

---

## 7. Swift 画像処理設計

### 7.1 処理フロー

1. 標準入力を上限バイト数まで読む。
2. JSONをデコードし、プロトコル・必須項目・MIMEを検証する。
3. Base64をデコードし、長さを検証する。
4. ImageIOでJPEGを読み込む。
5. EXIF Orientationを適用し、sRGB / 8bitの描画用ビットマップへ正規化する。
6. 画素数を検証する。
7. 顔検出を実行する。
8. 顔の輪郭に沿った白塗りを描画する。
9. JPEG品質0.9で再エンコードする。
10. Base64化したJSONを標準出力へ1行で返す。

標準出力はJSONのみ。ログは標準エラー出力へ出す。

### 7.2 静止画の顔検出

既存動画モードの多段タイル検出を、静止画では1回ずつ実行する。

- 全体フレーム
- 粗タイル（1200×900）
- 細タイル（640×640）
- 極小タイル（240×240）

動画モードの `fineEvery` / `tinyEvery` は静止画では使わない。全タイルを1回走査し、IoUで重複を除去する。

既存処理を再利用する。

- `VNDetectFaceRectanglesRequest`
- `VNDetectFaceLandmarksRequest`
- 顎輪郭と上部アーチのポリゴン
- 輪郭なしの場合の楕円
- 白 `#FFFFFF`
- 境界を少し外側へ広げる

### 7.3 JPEG の正規化

- EXIF Orientationを適用し、出力は `up` に正規化する。
- 出力色空間はsRGBを基本とする。
- 出力JPEGは品質0.9。
- EXIF/GPS/撮影日時/機材情報を出力しない。
- 入力はJPEGのみ。PNG/HEICはv1の対象外。
- 透過画像は扱わない。

### 7.4 パフォーマンス目標

初期目標（実装後に計測して確定）:

- 1280×720 JPEG: 3秒以内
- 12MP JPEG: 10秒以内
- メモリ使用量: 300MiB以下

Webカメラスナップショットは通常1280×720前後を想定する。元映像の解像度は環境で変わるため、実装時に実画像で計測する。

### 7.5 Swift 側のファイル構成（実装）

```text
removeFace/
  remove_faces.swift   # 既存video CLI + imageモード + JSON/JPEG処理
  remove-faces         # ビルド・実行ラッパー（変更なし）
```

- 既存ビルドを維持するため、画像モードは `remove_faces.swift` 内に追加した。
- `remove-faces image` は動画処理より先にディスパッチする。
- 既存の `<input.mov>` は従来の処理へ流す。
- 検出・重複除去・`maskPolygon` は動画モードと共有する。
- 画像モードの白塗りは `CGContext` 用に別実装し、動画の `CVPixelBuffer` 描画には触れていない。
- 画像モードはAVFoundationに依存しない。ImageIO / CoreImage / CoreGraphics / Visionを使用する。
- 複数ファイルへの分割は、ビルドラッパーを変更する将来のリファクタリングとする。

### 7.6 バージョン管理

- `protocolVersion`: NodeとSwiftで一致。Nodeは `1` のみ受け付ける。
- バイナリバージョン: `--version` で確認。
- macOS最低動作バージョン: ビルド時に固定。
- 既存動画モードの回帰テストを必須とする。

---

## 8. Node.js バックエンド設計

### 8.1 配置案

```text
packages/backend/src/removeFaceImage/
  config.ts              # 環境変数・上限
  protocol.ts            # JSON型・エラーコード
  errors.ts              # RemoveFaceImageError
  spawnClient.ts         # 子プロセス起動・タイムアウト・出力検証
  snapshotRepository.ts  # chatsの最新エントリ取得
  index.ts               # maskImage() 公開API
```

HTTPルートは `packages/backend/src/app.ts` に追加する。既存の `Express.json()` 設定は変更しない。

### 8.2 環境変数

`.env` は既存の `src/env.ts` で読み込まれる。新しい設定も読み込み後に評価する。

| 変数 | 既定値 | 内容 |
| --- | --- | --- |
| `REMOVE_FACE_ENABLED` | `false` | 機能の有効化 |
| `REMOVE_FACE_BIN` | なし | Swiftバイナリの絶対パス。有効時は必須 |
| `REMOVE_FACE_TIMEOUT_MS` | `60000` | 1リクエストのタイムアウト |
| `REMOVE_FACE_MAX_INPUT_BYTES` | `33554432` | Swift入力JSONの上限（32MiB） |
| `REMOVE_FACE_MAX_BASE64_BYTES` | `29360128` | Redisから取得するBase64画像の上限（28MiB） |
| `REMOVE_FACE_MAX_RESPONSE_BYTES` | `37748736` | Swift出力JSONの上限（36MiB） |
| `REMOVE_FACE_CONCURRENCY` | `1` | 同時実行数 |
| `REMOVE_FACE_MAX_QUEUE` | `4` | 待ち行列上限 |
| `REMOVE_FACE_PROTOCOL_VERSION` | `1` | 期待プロトコル |

バイナリパスはクライアントから受け取らない。

### 8.3 公開 API 案

```ts
export type RemoveFaceImageInput = {
  base64: string;
  mimeType: "image/jpeg";
  requestId: string;
  minConfidence?: number;
};

export type RemoveFaceImageResult = {
  base64: string;
  mimeType: "image/jpeg";
  width: number;
  height: number;
  facesDetected: number;
  processingMs: number;
  warnings: string[];
};

export type RemoveFaceImageStatus = {
  available: boolean;
  version?: string;
  protocolVersion?: number;
  reason?: string;
};

export interface RemoveFaceImageService {
  status(): RemoveFaceImageStatus;
  maskImage(input: RemoveFaceImageInput): Promise<RemoveFaceImageResult>;
}
```

`snapshotRepository` がRedisから取り出したJPEGを `maskImage` に渡す。サービス自体はRedisを知らない。

### 8.4 Redis スナップショット取得

`snapshotRepository.ts` の責務:

- `chatsRedis.peekLatest()` を呼ぶ
- `video` のData URLを検証
- Base64部分を抽出
- 長さを検証
- `timestamp` を返す

戻り値の例:

```ts
type SnapshotImage = {
  base64: string;
  mimeType: "image/jpeg";
  timestamp?: number;
};
```

Redisが空、`video` がない、Data URLでない、サイズ超過の場合は専用エラーを投げる。

### 8.5 子プロセス起動

`execFile` ではなく `spawn` を使う。

```ts
const child = spawn(binPath, ["image", "--stdio"], {
  stdio: ["pipe", "pipe", "pipe"],
  shell: false,
});
```

要件:

- 標準入力にJSONを書き、`end()` する
- 標準出力を上限バイトまで蓄積する
- 上限超過時は子プロセスをkillする
- 標準エラーは末尾8KiBだけ保持する
- タイムアウト時は `SIGTERM`、1秒後に `SIGKILL`
- `close` / `error` / タイムアウトのいずれか1回だけ確定する
- `AbortSignal` はv1では未対応
- 終了後にストリームを破棄する

### 8.6 入力・出力の検証

Node側で行う:

- Base64文字列の長さ
- Base64としての妥当性（早期チェック）
- JPEG Data URLのプレフィックス
- 出力JSONの必須項目・型・サイズ
- 子プロセスの終了コード

Node側で行わない:

- 画像の本格デコード
- 画素数の最終判定
- 顔検出

これらはSwift側の責務とする。`sharp` での二重デコードは行わない。

### 8.7 初回リクエスト時のヘルスチェック

- `process.platform !== "darwin"` は利用不可
- `REMOVE_FACE_ENABLED` が `true` でなければ利用不可
- `REMOVE_FACE_BIN` が未設定なら利用不可
- 実行可能ファイルか確認
- 初回リクエスト時に `image --version` を短いタイムアウトで実行
- `protocolVersion` を検証

アプリ起動時には自動実行せず、最初の `POST /api/face-mask` で遅延評価する。利用不可でもバックエンド全体をクラッシュさせず、HTTPは503を返す。

### 8.8 同時実行と過負荷

- セマフォで `REMOVE_FACE_CONCURRENCY` を制御
- 待ち行列が上限を超えたら503 `BUSY`
- 画像処理はCPUを使うため、既定は1並列
- 同じクライアントからの多重POSTを防ぐレート制限を検討

### 8.9 ログ

現状はエラー時を中心に記録する:

- `requestId`
- 子プロセスの終了コード
- エラーコード
- 子プロセスのstderr末尾（最大8KiB）

成功時のBase64長・`facesDetected`・`processingMs` の詳細ログはv1では未実装。

記録しない:

- Base64画像
- Redisの生JSON
- 子プロセスのstderr全量
- 顔座標（返さない）

### 8.10 エラーコード

| コード | 意味 |
| --- | --- |
| `DISABLED` | 機能が無効 |
| `UNSUPPORTED_PLATFORM` | macOS以外 |
| `BINARY_NOT_FOUND` | バイナリ不在 |
| `BINARY_NOT_EXECUTABLE` | 実行権限なし |
| `PROTOCOL_MISMATCH` | プロトコル不一致 |
| `SNAPSHOT_NOT_FOUND` | Redisに画像がない |
| `SNAPSHOT_INVALID` | JPEG Data URLでない |
| `SNAPSHOT_TOO_LARGE` | 画像が上限超過 |
| `TIMEOUT` | タイムアウト |
| `PROCESS_FAILED` | 異常終了 |
| `INVALID_RESPONSE` | JSONや必須項目が不正 |
| `RESPONSE_TOO_LARGE` | 出力サイズ超過 |
| `BUSY` | 同時実行・待ち行列の上限 |
| `INVALID_REQUEST` | リクエスト形式が不正 |

---

## 9. HTTP ルート実装設計

### 9.1 ルート

`packages/backend/src/app.ts` に追加する。

```ts
app.post("/api/face-mask", async (req, res) => {
  // 1. REMOVE_FACE_ENABLED / platform / binary status
  // 2. snapshotRepository.peekLatest()
  // 3. removeFaceImageService.maskImage()
  // 4. res.status(200).json({ ok: true, ... })
});
```

既存の `Express.json()` を変更しない。本文は空または小さな `requestId` のみ。

### 9.2 ステータス対応

- 200: 顔あり・顔なしの両方
- 400: リクエスト形式不正
- 409: Redisにスナップショットなし
- 413: Base64長超過
- 422: JPEG Data URL不正・デコード失敗
- 503: 機能無効・バイナリ不在・キュー満杯
- 504: タイムアウト
- 500: 内部エラー

### 9.3 レスポンスサイズ

- JSON + Base64 JPEGは元JPEGの約1.33倍。
- 入力JPEG 27MBの場合、Base64は36MB。
- Nodeの `REMOVE_FACE_MAX_RESPONSE_BYTES` を超えたら500または413。
- nginxのバッファリング・タイムアウトを確認する。
- `Content-Length` が大きくなるため、必要なら圧縮を無効化または調整する。

### 9.4 認証・レート制限

- 既存のHTTPS/WSSの保護に従う。
- 新エンドポイントを無認証で公開しない。
- 同時実行1、待ち行列4を超えたら503。
- 必要ならIP単位のレート制限を追加する。

---

## 10. 既存 FACEDETECT との関係

既存の [`document/faceDetect.md`](faceDetect.md) の機能は変更しない。

| 項目 | 既存FACEDETECT | 新画像白抜き |
| --- | --- | --- |
| 実行場所 | ブラウザ | Node + Swift |
| ライブラリ | face-api.js | Apple Vision |
| 入力 | カメラ映像 | Redisの最新JPEG |
| 出力 | 正面判定・シナリオ起動 | 白抜きJPEG |
| トリガー | `faceDetectFromClient` | `POST /api/face-mask` |
| シナリオ | `faceDetectScenario` | なし |

新しいエンドポイントから `faceDetectScenario` を呼ばない。既存の `faceDetectFromClient` に画像データを追加しない。

---

## 11. 配布・デプロイ

### 11.1 同一Mac上での実行

- Node.jsバックエンドとSwiftバイナリは同一Mac上。
- NodeはSwiftを子プロセスとして直接起動する。
- SwiftをHTTPサーバーとして公開しない。
- ネットワーク越しの呼び出しは行わない。

### 11.2 バイナリ配置

- Nodeアプリ起動時にSwiftをコンパイルしない。
- `REMOVE_FACE_BIN` にビルド済みバイナリの絶対パスを設定する。
- 開発時はremoveFaceリポジトリの `.build/remove-faces` を指定できる。
- 本番はリポジトリ外の安定パスに配置する。
- バイナリをchatリポジトリへコミットしない。

開発例:

```bash
# removeFace側
cd /path/to/removeFace
./remove-faces --help

# chat_dev側の.env（コミットしない）
REMOVE_FACE_ENABLED=true
REMOVE_FACE_BIN=/path/to/removeFace/.build/remove-faces
```

### 11.3 アーキテクチャ

- Apple Siliconは `arm64`。
- Intel Macが必要なら `x86_64` を別ビルド。
- 配布時はコード署名・公証を検討。
- macOSの最低バージョンを固定する。

### 11.4 バージョン互換性

- Nodeの初回リクエスト時に `image --version` を実行。
- `protocolVersion` が一致しない場合は画像機能だけ無効化し、バックエンド全体は起動する。
- バイナリ更新時はNodeの再起動またはヘルスチェック再実行が必要。

---

## 12. テスト設計

### 12.1 Swift

- 1280×720 JPEGの正常処理
- 顔0件（成功し、JPEGが返る）
- 顔1件・複数件
- EXIF Orientation
- 不正JSON、Base64不正、JPEG以外
- 画素数超過、入力サイズ超過
- 標準出力がJSONのみ
- 既存動画モードの回帰

### 12.2 Node

Vitestで、実バイナリに依存しないテストを行う。

- `chats` の最新エントリ取得
- `chats` が空
- `video` がない
- JPEG Data URLでない
- Base64長超過
- 正常なJSON応答
- 子プロセスの異常終了
- タイムアウトとkill
- 出力サイズ超過
- 同時実行・キュー上限
- バイナリ不在
- macOS以外

実際のSwiftバイナリを使う結合テストはmacOS上でのみ実行する。

### 12.3 HTTP

- 200/400/409/413/422/503/504/500の各分岐
- Redisモックとサービスモック
- レスポンスの `Content-Type`
- Base64をログに出さないこと
- 既存APIに影響がないこと
- `Express.json()` の100KB上限を変更していないこと

### 12.4 受け入れ条件

- `POST /api/face-mask` で `chats` の最新JPEGが白抜きされる
- 顔0件でも200とJPEGが返る
- Redisが空なら409
- 既存FACEDETECTと動画処理に回帰がない
- 既存バックエンドテストが通る
- 子プロセスがタイムアウト後に残らない
- ログにBase64が出ない
- macOS以外では503

---

## 13. リスクと未決事項

### リスク

- **`chats` のFIFO競合**: 最新フレームが再生で消費されると取得できない。恒久的な用途では専用キーが必要。
- **レスポンスサイズ**: Base64 JPEGは元画像の約1.33倍。最大36MBのJSONをNode/nginx/クライアントが扱えるか確認が必要。
- **プロセス起動コスト**: 1リクエスト1プロセス。頻繁な呼び出しでは常駐ワーカーが必要になる可能性。
- **検出限界**: 極小顔・横顔・マスク着用は見逃す可能性。
- **macOS依存**: 同一Mac前提。他OSでは動作しない。
- **認証・レート制限**: 既存HTTPの保護方針に合わせる必要。
- **画像の機密性**: Base64は暗号化ではない。ログ・通信・保存を制限する。

### 残課題

1. 既存HTTPの認証・レート制限をどう適用するか（現状はサービス内の同時実行・待ち行列のみ）
2. レスポンス最大36MBをクライアント・nginxが扱えるか
3. `chats` のFIFO競合を許容するか、専用スナップショットキーを追加するか
4. バイナリの本番配置パスと署名方針
5. `minConfidence` をHTTPから変更可能にするか（現状は既定0.45）
6. 複数ファイルへのSwiftリファクタリングを行うか

実装済みの決定:

- パスは `POST /api/face-mask`
- `requestId` は任意。省略時はサーバーがUUIDを生成
- 出力はJPEG品質0.9、Base64、Data URLプレフィックスなし

---

## 14. 実装フェーズ

### Phase 1: Swift 画像モード

- 共通処理の分離
- `image` サブコマンド
- JPEGデコード/エンコード
- JSONプロトコル
- 上限・エラーコード
- Swiftテスト

### Phase 2: Node サービス

- `chatsRedis.peekLatest()`
- `snapshotRepository`
- `RemoveFaceImageService`
- 子プロセス起動、タイムアウト、同時実行制御
- Vitest（偽バイナリ）

### Phase 3: HTTP API

- `POST /api/face-mask`
- ステータスコード・エラー変換
- 認証・レート制限
- レスポンスサイズ検証
- E2Eテスト

### Phase 4: 配布

- バイナリ配置
- バージョン確認
- 署名・公証
- 運用・ロールバック

---

## 15. 参考

- removeFace: <https://github.com/kndkndknd/removeFace>
- 既存顔検出: [`document/faceDetect.md`](faceDetect.md)
- WebカメラJPEG生成: [`packages/frontend/src/canvasEvent/toBase64.ts`](../packages/frontend/src/canvasEvent/toBase64.ts)
- CHATキュー: [`packages/backend/src/redis/streamsRedis.ts`](../packages/backend/src/redis/streamsRedis.ts)
- HTTP設定: [`packages/backend/src/app.ts`](../packages/backend/src/app.ts)
- 既存子プロセス例: [`packages/backend/src/voice/synthesizeVoice.ts`](../packages/backend/src/voice/synthesizeVoice.ts)
