# STATUS コマンド仕様 (`printStatus`)

## 概要

コマンド入力端末へ、現在のクライアント・ストリーム・全体設定を一覧表示する。
状態の参照のみを行う読み取り専用コマンドで、state の変更は行わない。

対象コマンドは以下の3つ（大文字・完全一致）。

| コマンド | 表示内容 |
|---|---|
| `CLIENT STATUS` | 接続中の全クライアント設定と、クライアント×ストリームごとの GRID / QUANTIZE 状態 |
| `STREAM STATUS` | 全ストリームの設定と、GRID が ON のクライアント index |
| `TOTAL STATUS` | 全体設定のみ |

## 実装構成

| ファイル | 役割 |
|---|---|
| `packages/backend/src/cmd/status.ts` | 状態収集・文字列整形・コマンド実行 |
| `packages/backend/src/cmd/receiveEnter.ts` | STATUS コマンドのルーティング |
| `packages/frontend/src/canvasEvent/textLayout.ts` | 複数行テキストの折り返し・フォントサイズ計算 |
| `packages/frontend/src/canvasEvent/textEvent.ts` | `\n` を含む場合の複数行描画 |
| `packages/backend/test/cmd/status.test.ts` | バックエンド単体テスト |
| `packages/frontend/test/canvasEvent/textLayout.test.ts` | レイアウト計算の単体テスト |

### ルーティング

`receiveEnter.ts` で `strings.includes(" ")` による `splitSpace` 分岐より前に判定する。
`CLIENT STATUS` などを `splitSpace` に渡すと `CLIENT` が不明コマンド扱いになるため。

```ts
} else if (isStatusCommand(strings)) {
  runStatusCommand(strings, id);
} else if (strings.includes(" ")) {
  splitSpace(strings.split(" "), id);
}
```

### 出力先

`stringEmit(text, false, sourceId, { align: "left" })` でコマンド入力端末のみへ送る。

- `timeout: false` のため、次の入力などで上書きされるまで表示を保持する
- `align: "left"` を付与し、STATUS の表示だけ左詰めにする
- `align` を付けない既存の `stringsFromServer` は従来どおり中央配置
- `voiceEmit` は行わない
- 入力内容は既存の `cmdLogging` に記録され、`previousState.text` も通常コマンド同様に更新される

## 対象ストリーム

`CHAT` を先頭に、`streamList` の全ストリームを重複除去して対象にする。

```ts
Array.from(new Set(["CHAT", ...streamList]))
```

既定は `CHAT`, `PLAYBACK`, `TIMELAPSE`, `EMPTY`。
`UPLOAD` や `RECORD AS` などで動的追加されたストリームも含まれる。

## CLIENT STATUS

`clientState.client` の全クライアントを `index` 昇順（同一 index は ID の辞書順）で表示する。

### 取得項目

| 表示項目 | 取得元 |
|---|---|
| `[index]` | `clientState.client[id].index` |
| `stream` | `clientState.client[id].stream` |
| `proj` | `clientState.client[id].projection` |
| `face` | `clientState.client[id].facedetection` |
| `nc` | `clientState.client[id].noiseCancel` |
| `stt` | `sttState.enabledClients.has(id)` |
| `torch` | `clientState.client[id].torchSupported` |
| `bpm` | `bpmState[id]?.bpm` |
| `voice` | `cmdState.VOICE.includes(id)` |
| `videochat` | `clientState.client[id].videoChatTarget`（VIDEOCHAT の中継対象か） |
| `STREAMS ... G= / Q=` | `bpmState[id]?.stream?.[stream]?.gridFlag` / `quantizeFlag` |

### 表示形式

```text
CLIENT STATUS
[0] stream=1 proj=0 face=1 nc=0 stt=1 torch=1 bpm=60 voice=0 videochat=1
STREAMS CHAT G=0 Q=0 | PLAYBACK G=1 Q=0 | TIMELAPSE G=0 Q=0 | EMPTY G=0 Q=0
```

- 真偽値は `1` / `0`
- `bpmState[id]` やストリーム設定が存在しない場合は `-`
- クライアントが0件の場合は `CLIENT: none`

## STREAM STATUS

対象ストリームごとに1行表示する。

### 取得項目

| 表示項目 | 取得元 |
|---|---|
| `rate` | `sampleRateState.sampleRate[stream]` |
| `rateRnd` | `sampleRateState.randomrate[stream]` |
| `glitch` | `glitchState.glitch[stream]` |
| `orderRnd` | `streamState.random[stream]` |
| `grid` | `bpmState[id].stream[stream].gridFlag === true` のクライアント `index` 一覧 |

`grid` はクライアント×ストリーム単位の設定を集約し、昇順のカンマ区切りで表示する。
GRID が ON のクライアントがいない場合は `-`。

### 表示形式

```text
STREAM STATUS
CHAT rate=44100 rateRnd=0 glitch=0 orderRnd=1 grid=0,2
PLAYBACK rate=44100 rateRnd=1 glitch=1 orderRnd=0 grid=-
TIMELAPSE rate=44100 rateRnd=0 glitch=0 orderRnd=1 grid=1
EMPTY rate=44100 rateRnd=0 glitch=0 orderRnd=0 grid=-
```

- `rateRnd` = サンプルレートランダム化
- `orderRnd` = 再生順ランダム
- 値が未定義の場合は `-`

## TOTAL STATUS

全体設定のみを表示する。

### 取得項目

| 表示項目 | 取得元 |
|---|---|
| `FADE IN` / `OUT` | `cmdState.FADE.IN` / `cmdState.FADE.OUT` |
| `PORTAMENT` | `cmdState.PORTAMENT` |
| `VOICE_LANG` | `cmdState.voiceLang` |
| `CLICKFREQ` | `cmdState.CLICKFREQ` |
| `MUTE` | `flagState.mute` |
| `EMOJI` | `flagState.emoji` |
| `VOSK` | `flagState.vosk` |
| `STT_BRIDGE` | `sttState.bridgeClientId !== null` |
| `BUFFERSIZE` | `streamState.basisBufferSize` |
| `FLOATING` / `TILE` | `streamState.floating` / `streamState.tile` |
| `RANDOMRATE_MODE` | `sampleRateState.randomratemode` |
| `PROJECT` | `projectState.enabled` |

### 表示形式

```text
TOTAL STATUS
FADE IN=0 OUT=0
PORTAMENT=0
VOICE_LANG=en-US
CLICKFREQ=440
MUTE=OFF
EMOJI=OFF
VOSK=ON
STT_BRIDGE=OFF
BUFFERSIZE=8192
FLOATING=0 TILE=0
RANDOMRATE_MODE=random
PROJECT=OFF
```

- `MUTE` / `EMOJI` / `VOSK` / `STT_BRIDGE` / `PROJECT` は `ON` / `OFF`
- `MUTE=OFF` は UNMUTE、`EMOJI=OFF` は FUSEJI 相当
- `FLOATING` / `TILE` は `1` / `0`

## フロントエンドの複数行表示

既存の `stringsFromServer` テキスト描画は、`\n` を改行として扱わず16文字ごとに自動折り返ししていた。
STATUS の複数行表示のため、`textEvent.ts` の `print()` に `\n` を含む場合だけ通る分岐を追加した。

### レイアウト仕様 (`textLayout.ts`)

- `\r\n` / `\n` で明示的に行分割
- 各行は前後の空白を除き、連続空白を単一空白にまとめる
- 半角1・全角2の視覚幅で計算し、64を超える行は単語単位で折り返す
- 単語自体が64を超える場合は文字単位で強制分割する
- 空行は保持する
- フォントサイズは以下を満たす範囲で最大32pxに制限する
  - 幅: `canvasWidth * 4 / 3 / 最大行幅`
  - 高さ: `canvasHeight * 0.85 / (行数 * 1.25)`
- 行間は `fontSize * 1.25`
- 既定の複数行ブロックはキャンバス中央に配置する
- `align: "left"` の場合は各行を左詰めにし、左余白はキャンバス幅の5%（`canvasWidth / 20`）とする
- `align` は `stringsFromServer` の任意フィールドとして送り、STATUS コマンドだけが指定する

`\n` を含まない文字列は従来の描画処理をそのまま通るため、既存コマンドの表示仕様は変わらない。

## テスト

- バックエンド: `packages/backend/test/cmd/status.test.ts`
  - コマンド判定
  - 対象ストリームの順序・重複除去
  - クライアントの index 昇順ソート
  - クライアント・ストリーム・全体設定の収集と整形
  - 欠損値の `-` 表示
  - 入力端末のみへの `timeout=false`・`align="left"` 送信
- バックエンド: `packages/backend/test/socket/ioEmit/stringEmit.test.ts`
  - `align` 未指定時の従来ペイロード維持
  - `align="left"` 指定時のペイロード付与
- フロントエンド: `packages/frontend/test/canvasEvent/textLayout.test.ts`
  - 全角幅計算
  - 明示的改行の維持
  - 単語単位の折り返し
  - 行数に応じたフォントサイズ縮小
  - 空行保持
  - 左詰めアンカーと中央配置アンカー

## 懸念点・制限

- **大量接続・大量ストリーム時の可読性**: 行数が増えるとフォントサイズが小さくなる。現状はページングやスクロールを持たないため、非常に多い場合は読みにくくなる。
- **スナップショット表示**: コマンド実行時点の状態を表示するのみで、自動更新はしない。再確認には再実行が必要。
- **既存テキスト表示との共有**: `textEvent.ts` は全コマンドで共有される。`\n` を含む場合のみ新レイアウトを通すことで既存表示への影響を抑えているが、複数行テキストを送る将来機能もこのレイアウト仕様に従う。
- **空白の正規化**: 複数行レイアウトでは行頭・行末の空白を除き、連続空白を単一空白にまとめる。インデントや空白の位置を厳密に保つ用途には向かない。
- **モバイル幅での表示**: 視覚幅64を基準に折り返すため、小さい画面では幅制約によりフォントがさらに小さくなる。
- **入力端末のみ表示**: `stringEmit` の宛先を入力端末 ID に限定している。他の端末でも共有したい場合は仕様変更が必要。
- **コマンドの完全一致**: 小文字や別語順（例: `STATUS CLIENT`）は対象外。既存コマンドと同様に大文字・完全一致のみ受け付ける。
- **HELP 未登録**: `helpList` への `CLIENT STATUS` 等の追加は行っていない。
- **GRID の集約表示**: `STREAM STATUS` の GRID はクライアントごとの設定を index 一覧に集約した表示であり、全 ON / 全 OFF / 混在の区別は index 一覧から読み取る必要がある。なお `streamState.grid` は未使用のため参照していない。
- **永続化状態と実行時状態の混在**: 表示値は in-memory state（`clientState` / `bpmState` / `projectState`）と Redis 永続化 state（`cmdState` / `flagState` / `streamState` / `sampleRateState` / `glitchState`）の現在値であり、再接続や再起動で消える項目・復元される項目が混在する。
