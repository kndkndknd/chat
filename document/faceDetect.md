# 顔検出・複数顔通知（face-api.js）

`face-api.js` を用いたブラウザ側の顔検出と、検出結果をバックエンドへ通知する仕様。

- 個人識別は行わない。顔の検出・表情ラベル・スコアだけを扱う。
- 正面判定によるゲートは行わない。横顔・斜め顔も検出されれば通知対象。
- 複数顔を検出し、1回の検出につき1つの `faces` 配列として通知する。
- 顔検出をトリガーにしたシナリオ実行は行わない。
- 白黒点滅・スナップショット表示は行わない。

---

## 1. モデル

`packages/frontend/public/models/` に配置し、ビルド時に
`packages/backend/static/models/` へコピーされる。

- `tiny_face_detector_model-*` — 顔検出
- `face_landmark_68_tiny_model-*` — 68点ランドマーク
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

- 検出された全顔のランドマークをキャンバスへ描画
- 顔の向き・正面度によるフィルタは行わない
- 推論・描画が失敗してもループは止めず、次周期で再試行する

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
- 確定したトラックは1回だけ通知
- `TRACK_LOST_MS = 500ms` 以上検出されなければトラックを破棄
- 破棄後に再登場した顔は新しいトラックとして再通知
- 最大 `MAX_TRACKED_FACES = 8` 顔。超過時は面積・スコア順で上位8件

トラッキングは見た目の位置による簡易追跡であり、個人識別ではない。

### 2.3 通知

- 新しい顔が確定したときだけ送信
- 現在の確定トラックを1つの `faces` 配列にまとめる
- `EMIT_INTERVAL_MS = 1000ms` の間隔でバッチ化
- 送信待ちの顔は次の送信に含める
- 代表顔（面積最大）のフィールドを旧形式互換用にトップレベルへ複製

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

顔検出をトリガーにしたシナリオ・録画・ストリーム停止・M5制御は行わない。
`scenario/faceExpressionBranch.ts` は今回の経路からは呼ばない。

---

## 4. 制限・注意

- `TinyFaceDetector` が横顔を検出できるかはモデル依存で、保証されない。
  正面ゲートは外したが、検出器の閾値・モデルは変更していない。
- 横顔・低画質では表情の確信度が下がる。
- トラッキングはIoU/中心距離による簡易追跡のため、
  顔の交差や激しい移動でIDが入れ替わることがある。
- 複数顔で最大8件を超えた場合、面積・スコアの上位8件だけを通知する。
- 顔検出の自動テストはトラッキングの純粋関数のみ。
  実画像での横顔・複数顔の検出率は手動確認が必要。

---

## 5. 関連ファイル

### フロントエンド

- `packages/frontend/src/faceApi/index.ts` — 検出ループ・描画・通知
- `packages/frontend/src/faceApi/tracking.ts` — トラッキング・ペイロード生成
- `packages/frontend/src/socket.ts` — `clientSettingsFromServer` による起動/停止
- `packages/frontend/public/models/` — face-api.js モデル

### バックエンド

- `packages/backend/src/socket/validateMessage.ts` — `faces` 配列/旧形式の検証
- `packages/backend/src/socket/wsServer.ts` — `faceDetectFromClient` 受信
- `packages/backend/src/clientSetting/connectFromClient.ts` — 接続時の `facedetection`
- `packages/backend/static/models/` — face-api.js モデル

### テスト

- `packages/frontend/test/faceApi/tracking.test.ts`
- `packages/backend/test/socket/validateMessage.test.ts`
