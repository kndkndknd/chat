# プロジェクトモード

`PROJECT` コマンドで切り替える、`/project` 端末
（`clientState.client[id].projection === true`）向けの音声・映像振り分けモード。

---

## 1. 要件

### 1.1 モードの開始・終了

- コマンド `PROJECT` を実行し、接続中クライアントに `/project` が含まれている場合、
  プロジェクトモードに入る。
- `/project` クライアントが 1 台も接続されていない状態で `PROJECT` を実行した場合、
  コマンド入力端末だけに `textPrint("no project")` を返し、
  プロジェクトモードには入らない。
- `PROJECT` は再実行でトグルする。
- モード状態はサーバー再起動でリセットされる（in-memory、Redis 永続化しない）。
- 最後の `/project` クライアントが切断したとき、自動的にモードを OFF にする。

### 1.2 サイン波の振り分け

プロジェクトモード中:

- `220Hz` 未満のサイン波はすべて `/project` 端末で再生し、
  ほかの端末では再生されない。
- `220Hz` 以上のサイン波はすべて `/project` 以外の端末で再生し、
  `/project` 端末では再生されない。
- BASS も同様に project 側へ振り分ける（BASS の音階は 55〜110Hz で常に 220Hz 未満）。
- モード ON 時点で既に鳴っている逆側のサイン波はそのままとする。
- `TWICE` / `HALF` によって 220Hz の境界をまたぐ場合は、旧端末を停止して
  許容側の端末へ移設する。
- モード ON 時点で非 project 端末で鳴っている BASS は project 側へ移設する。
- `SIMULATE`、`METRONOME`、`CLICK`、`WHITENOISE`、`FEEDBACK` などは対象外。

### 1.3 ストリーム音声の振り分け

`CHAT`、`PLAYBACK`、`TIMELAPSE`、`UPLOAD`、任意の named stream、`EMPTY` など
すべてのストリームが対象。

プロジェクトモード中:

- 再生サンプル周波数が `13230Hz`（0.3倍速）未満の音声はすべて `/project` 端末で再生し、
  ほかの端末では再生されない。
- 再生サンプル周波数が `13230Hz` 未満の映像は、`/project` 端末で TILE 再生すると
  同時に、非 `/project` 端末のうちランダムな 1 台でも音声なしで全画面再生する。
  - 選択はチャンクごとに行う。
  - 送信元が非 `/project` 端末の場合は送信元を優先的に除外し、他に候補が無ければ
    送信元も候補に含める。
  - 非 `/project` 端末が 0 台の場合は全画面再生しない。
- 再生サンプル周波数が `13230Hz` 以上の音声はすべて `/project` 以外の端末で再生し、
  `/project` 端末では再生されない。
- 「再生サンプル周波数」は実際にクライアントへ送出する実効値
  （`SAMPLERATE` 設定および `RANDOM RATE` のランダム化反映後）とする。
- 許容側の候補が 0 台の場合は再生せずドロップする
  （反対側へはフォールバックしない。バッファ・キューも消費しない）。

### 1.4 画像の TILE 送出

プロジェクトモード中:

- `CHAT` 等のストリームのすべての画像は、音声を再生する端末へ送信・再生すると
  同時に、画像のみ `/project` 端末にも送信し、TILE として再生する。
- project 端末が音声の再生端末である場合、その端末へ
  「音声＋画像の TILE 描画＋次フレーム要求」を 1 メッセージで送り、
  TILE として再生する。
- さらに project 端末が音声の再生端末である場合、非 project 端末のうちランダムな
  1 台へ画像のみを送信し、音声なしで全画面再生する（チャンクごとに選択）。
- `/project` 端末が複数ある場合、画像は全 project 端末へ TILE mirror する。

### 1.5 複数 `/project` 端末

- 音声の宛先は、許容側の候補から毎回ランダムに 1 台選択する。
- 画像は全 project 端末へ TILE mirror する。

### 1.6 既存の宛先指定との優先関係

- 閾値ルーティングは、明示 target、PA、`streamState.target` より優先する。
- 禁止側の target が明示された場合は、許容側の候補へ再ルーティングする。
- 許容側の候補が 0 件の場合は無音（再生しない）。

### 1.7 VIDEOCHAT の振り分け

VIDEOCHAT 対象端末（`videoChatTarget === true`）を対象に、リクエストに載せる
再生サンプルレート（`SAMPLERATE` の `VIDEOCHAT` 値、既定 44100Hz。`RANDOM RATE`
有効時はクリップ再生ごとに選ばれた実効値）で振り分ける。
0.3 倍速 = 13230Hz を境界とし、閾値は STREAM と同じ。

プロジェクトモード中:

- 再生サンプルレートが `13230Hz` 以上（0.3 倍速以上）:
  - 非 project の VIDEOCHAT 対象端末 1 台へ `videoChatRequestFromServer` を送り、
    音声・映像を両方再生して次クリップを録画する。
  - VIDEOCHAT 対象の全 project 端末へ `videoChatMirrorFromServer`（`tile` 付き）を送り、
    映像のみ TILE 再生する（音声なし・録画なし）。
- 再生サンプルレートが `13230Hz` 未満（0.3 倍速未満）:
  - project の VIDEOCHAT 対象端末 1 台へ `videoChatRequestFromServer`
    （`tile` + `key` + `position` 付き）を送り、音声・映像を再生（映像は TILE）して
    次クリップを録画する。
  - 他の VIDEOCHAT 対象 project 端末へ `videoChatMirrorFromServer`（`tile` 付き）を送り、
    映像のみ TILE 再生する。
  - 非 project の VIDEOCHAT 対象端末からランダムに 1 台選び（送信元を優先的に除外、
    他に候補が無ければ送信元を含む）、`videoChatMirrorFromServer`（`tile` なし）で
    映像のみ全画面再生する（音声なし）。
- 許容側の VIDEOCHAT 対象端末が 0 台の場合は再生せず、クリップを Redis キュー先頭へ
  戻す（反対側へはフォールバックしない）。
- プロジェクトモード OFF 時は従来どおり、全 VIDEOCHAT 対象端末からランダムに選んだ
  1 台で音声・映像を再生する。

---

## 2. 仕様詳細

### 2.1 `/project` 端末の判定

既存の `connectFromClient.ts` の判定をそのまま利用する。

- `clientMode === "client"` かつ `urlPathName` に `"project"` を含む場合、
  `clientState.client[id].projection = true` となる。
- プロジェクトモードの対象・候補判定は `projection === true` で行う。

### 2.2 PROJECT コマンド

実装: `packages/backend/src/cmd/receiveEnter.ts`,
`packages/backend/src/project/projectCommand.ts`

| 現在の状態 | 条件 | 動作 |
| --- | --- | --- |
| OFF | project 端末あり | モード ON、BASS を project 側へ移設、入力端末へ `PROJECT: ON` |
| OFF | project 端末なし | 何も変更せず、入力端末だけに `no project` |
| ON | 任意 | モード OFF、TILE 台帳クリア、全 project 端末へ TILE 消去通知、入力端末へ `PROJECT: OFF` |

- 最後の project 端末切断時は `wsServer.ts` の close 処理から
  `handleProjectClientDisconnect()` を呼び、自動 OFF と TILE 台帳クリアを行う。
- 状態は `state/states/projectState.ts` の in-memory オブジェクト。

### 2.3 サイン波・BASS のルーティング

実装: `packages/backend/src/project/projectMode.ts`,
`packages/backend/src/cmd/pickupCmdTarget.ts`,
`packages/backend/src/cmd/sinewaveChange.ts`,
`packages/backend/src/cmd/charProcess.ts`

#### 候補フィルタ

- `freq < 220` → `"project"`
- `freq >= 220` → `"normal"`
- BASS → 常に `"project"`（プロジェクトモード中）
- `clientState.cmdClient` のうち接続中かつ指定側に一致する端末だけを候補にする。
- 明示 target が有効でも禁止側なら採用せず、通常の候補選択へフォールバックする。
- 同じ周波数を鳴らしている端末の探索・未発音端末の探索も、指定側の端末だけを対象にする。
  （モード ON 時点で逆側に残っている既存サイン波は同一周波数トグルに使わない）

#### TWICE / HALF の境界またぎ

`sinewaveChange.ts` は全対象または `options.id` の周波数を 2 倍 / 1/2 する。

- モード OFF 時: 従来どおり同じ端末へ新しい周波数を送る。
- モード ON 時:
  - 新しい周波数の許容側と現在の端末が一致する場合:
    同じ端末の周波数を更新する。
  - 一致しない場合（220Hz をまたぐ等）:
    1. 旧端末へ `SINEWAVE` `flag: false` / `fade: OUT` を送って停止
    2. `currentState.sinewave` から旧端末を削除
    3. `cmdClient` のうち新しい周波数の許容側から候補を選ぶ
       （未発音端末を優先し、なければランダム）
    4. 新端末へ `SINEWAVE` `flag: true` / `fade: 0` を送り、
       `currentState.sinewave` を更新
    5. 許容側に候補が 0 台なら停止のみ

#### BASS の移設

- モード ON 時に `currentState.cmd.BASS` に非 project 端末が含まれている場合:
  1. その端末へ `BASS` `flag: false` / `fade: OUT` を送る
  2. `currentState.cmd.BASS` から除外
  3. project 側で既に BASS が鳴っていなければ、`cmdClient` の project 候補から
     ランダムに 1 台選び `BASS` `flag: true` / `fade: IN` を送って状態更新
  4. project 候補が 0 台なら停止のみ
- 旧キーボード経路の直接 BASS（`charProcess` の `"BASS"` / `"BASSS"`）も、
  モード中は project 候補へルーティングする。候補 0 台なら送らない。

### 2.4 ストリーム音声のルーティング

実装: `packages/backend/src/stream/effectiveSampleRate.ts`,
`packages/backend/src/stream/pickupStreamTarget.ts`,
`packages/backend/src/stream/resolveStreamTarget.ts`,
`packages/backend/src/stream/execStream.ts`,
`packages/backend/src/stream/chatReceive.ts`,
`packages/backend/src/stream/resolvePlaybackRequest.ts`

#### 実効サンプルレートの決定

`resolveEffectiveSampleRate(source)` が送出直前の実効値を返す。

1. 基準値: `sampleRateState.sampleRate[source]`
2. `sampleRateState.randomrate[source]` が false なら基準値を返す
3. CHAT かつ `randomratenote.CHAT` が true:
   `11025 + floor(random() * 10) * 11025`
4. CHAT かつ上記以外: `sampleRateRandomize("CHAT")`
5. その他: `randomRateForStream(source)`

- `execStream` / `paStreamEmit` / `execChat` は、宛先選択より前にこの値を確定する。
- 実際に送出する `stream.sampleRate` / `chunk.sampleRate` も同じ値にする。
- `randomrate` が有効な場合、チャンクごとに値が変わり、
  必要側（project / 非 project）もチャンク単位で切り替わり得る。

#### 側の判定

- `sampleRate < 13230` → `"project"`
- `sampleRate >= 13230` → `"normal"`

#### 宛先選択の優先順位（プロジェクトモード中）

`side` 指定ありの場合:

1. 明示 `target`（引数）
   - 接続中かつ `stream: true` かつ指定側に一致 → そのまま採用
   - 接続中だが逆側 → 下記の候補選択へ再ルーティング
   - 切断済み → 従来どおり空文字（フォールバックしない）
2. PA モード（`streamState.pa[source]`）
   - `paStreamClient` のうち接続中かつ指定側に一致する端末からランダム
   - 一致する PA 端末が 0 台なら、通常の候補選択（指定側）へフォールバック
3. 通常選択 `pickupStreamTarget(stream, from, { side })`
   - 第一候補: `streamState.target[stream]` のうち接続中かつ指定側
     - CHAT は `from` を除外
   - 第二候補: `from` が接続中かつ指定側
   - 第三候補: `clientState.streamClient` のうち接続中かつ指定側からランダム
   - いずれも 0 台なら `""`（反対側へはフォールバックしない）

#### 候補 0 件時の動作

- `execStream` / `paStreamEmit`: 宛先解決が空ならバッファ読み出し・index 更新を
  行わずに return する。
- `execChat`: 宛先が空ならチャンクを shift せず return する。
- `resolvePlaybackRequest`: プロジェクトモード中は `streamState.target.PLAYBACK` の
  メンバーシップ判定を行わず、`execStream` 側の側判定に委譲する。

### 2.5 画像の TILE 送出

実装: `packages/backend/src/stream/emitStreamWithTiles.ts`

- 有効条件: `streamState.tile || streamState.floating || isProjectMode()`
- ミラー対象:
  - プロジェクトモード中: `clientState.client` の全 project 端末
  - プロジェクトモード OFF（既存 TILE モード）: 従来どおり先頭の project 端末 1 台のみ

#### 送出パターン（プロジェクトモード中）

| 音声の宛先 | 音声宛先への送出 | project 端末への送出 | 非 project 端末への送出 |
| --- | --- | --- | --- |
| 非 project 端末 | 通常チャンク（音声＋画像）を TILE なしで送出 | 全 project 端末へ `audio` を除いた画像のみ `tile` + `mirror: true` | なし |
| project 端末 | 宛先へ `audio + tileMeta + request: true` を 1 メッセージで送出 | 他の project 端末がいる場合のみ、その端末へ画像のみ `tile` + `mirror: true` | ランダムな非 project 端末 1 台へ画像のみ `mirror: true`（`tile` なし） |

- `tileMeta(source, origin)` は既存の `tileLayout.ts` を利用する。
  - `origin` は `chunk.from ?? chunk.id`。
  - タイル矩形は既存の台帳でソース＋発信元ごとに管理・再利用される。
- 画像のみミラーには `audio` フィールドを含めない。
- 宛先が project 端末の場合、フロントは受信した 1 メッセージで
  音声再生・TILE 描画・次フレーム要求を行う。
- 宛先が非 project 端末の場合、フロントは通常どおり音声再生・画像表示・
  次フレーム要求を行い、project 端末は画像のみ TILE 描画する（音声再生・要求なし）。
- 宛先が project 端末の場合、フロントの非 project 全画面 mirror 受信端末は
  画像のみを `showImage` で全画面描画する（音声再生・次フレーム要求なし）。

### 2.6 フロントエンド受信処理

実装: `packages/frontend/src/socket.ts`

- `chatFromServer` / `streamFromServer` で `data.tile` が true の場合:
  - `data.mirror` が true（画像のみ）: 音声データの変換・再生を行わず、
    `drawTile(video, position, key)` のみ行う。
  - `data.mirror` が false: 音声を再生し、`data.request` があれば次フレームを要求する。
    `drawTile` も行う。
  - 既存の全画面描画（`showImage`）や通常の quantize 経路には流さない。
- `data.tile` が false かつ `data.mirror` が true の場合（非 project 全画面 mirror）:
  - 音声データの変換・再生を行わず、`showImage(video)` のみ行う。
  - `streamFlagState` / `loopChunk` / quantize 経路には流さず、
    次フレーム要求（`streamReq` / `chatReq`）も行わない。
- プロジェクトモード OFF 時は既存の `TILE` / `FLOATING` と同一挙動。

### 2.7 モード OFF・切断時

- `PROJECT` 再実行で OFF:
  - `clearTiles()` でタイル台帳をクリア
  - 接続中の全 project 端末へ `tileClearEmit(id)` を送信
  - 入力端末へ `PROJECT: OFF` を表示
- 最後の project 端末切断時:
  - `removeClientState(id)` 後に `handleProjectClientDisconnect()` を実行
  - モード OFF、`clearTiles()` を実行
- モード OFF 後は従来のルーティング・既存 TILE モードの挙動に戻る。

---

## 3. 主な実装ファイル

| ファイル | 役割 |
| --- | --- |
| `packages/backend/src/state/states/projectState.ts` | in-memory のモード状態 |
| `packages/backend/src/project/projectMode.ts` | 閾値判定・側判定・候補フィルタ |
| `packages/backend/src/project/projectCommand.ts` | PROJECT トグル、BASS 移設、切断時 OFF |
| `packages/backend/src/cmd/receiveEnter.ts` | `PROJECT` コマンド分岐 |
| `packages/backend/src/cmd/pickupCmdTarget.ts` | サイン波・BASS の候補制限 |
| `packages/backend/src/cmd/sinewaveChange.ts` | TWICE / HALF の閾値跨ぎ移設 |
| `packages/backend/src/cmd/charProcess.ts` | 直接 BASS 入力のルーティング |
| `packages/backend/src/cmd/splitSpace/index.ts` | `ALL <周波数>` の側フィルタ |
| `packages/backend/src/stream/effectiveSampleRate.ts` | 実効サンプルレート算出 |
| `packages/backend/src/stream/pickupStreamTarget.ts` | 側指定つきストリーム宛先選択 |
| `packages/backend/src/stream/resolveStreamTarget.ts` | 閾値優先の宛先解決 |
| `packages/backend/src/stream/resolvePlaybackRequest.ts` | モード中の PLAYBACK 継続要求許可 |
| `packages/backend/src/stream/execStream.ts` | 非 CHAT ストリーム送出 |
| `packages/backend/src/stream/chatReceive.ts` | CHAT 送出 |
| `packages/backend/src/stream/emitStreamWithTiles.ts` | TILE mirror / request 送出 |
| `packages/backend/src/media/videoChat.ts` | VIDEOCHAT の PROJECT モード振り分け・mirror 送出 |
| `packages/frontend/src/mediaRecorder/playRecording.ts` | VIDEOCHAT の音声なし再生・TILE 描画 |
| `packages/frontend/src/mediaRecorder/videoChat.ts` | VIDEOCHAT の main / mirror 再生管理 |
| `packages/frontend/src/canvasEvent/tile.ts` | 映像フレームの TILE 描画 |
| `packages/backend/src/socket/wsServer.ts` | 切断時の自動 OFF 呼び出し |
| `packages/frontend/src/socket.ts` | 画像のみ mirror の音声スキップ |

---

## 4. テスト

主な単体テスト:

- `packages/backend/test/project/projectMode.test.ts`
  - 220Hz / 13230Hz 境界、project 判定、側フィルタ、モード OFF 時制約なし
- `packages/backend/test/project/projectCommand.test.ts`
  - `no project`、トグル、TILE 消去、BASS 移設、切断時自動 OFF
- `packages/backend/test/cmd/pickupCmdTarget/commonPickupCmdTarget.test.ts`
  - サイン波・BASS の側制限、明示 target の再ルーティング、候補 0 件
- `packages/backend/test/cmd/sinewaveChange.test.ts`
  - TWICE / HALF の 220Hz 跨ぎ移設、同側変更
- `packages/backend/test/cmd/charProcess.test.ts`
  - 直接 BASS の project ルーティング
- `packages/backend/test/stream/effectiveSampleRate.test.ts`
  - randomrate / randomratenote の実効値
- `packages/backend/test/stream/pickupStreamTarget/pickupStreamTarget.test.ts`
  - 側フィルタ、from の側判定、候補 0 件で空文字
- `packages/backend/test/stream/pickupStreamTarget/pickupPaStreamTarget.test.ts`
  - PA の側フィルタ
- `packages/backend/test/stream/resolveStreamTarget.test.ts`
  - 明示 target・PA の側優先と再ルーティング
- `packages/backend/test/stream/resolvePlaybackRequest.test.ts`
  - モード中の PLAYBACK メンバーシップ緩和
- `packages/backend/test/stream/execStreamPlayback.test.ts`
  - 実効サンプルレートの側で宛先解決、宛先なし時バッファ未消費
- `packages/backend/test/stream/emitStreamWithTiles.test.ts`
  - 通常＋全 project mirror、project 宛先の音声＋TILE＋request、
    project 宛先時の非 project 全画面 mirror（送信元除外・候補 0 件）、
    既存 TILE モードでの先頭 1 台挙動
- `packages/backend/test/media/videoChat.test.ts`
  - PROJECT モードの 0.3 倍速境界、音声宛先と TILE / 全画面 mirror、
    非 project mirror の送信元除外、候補 0 件時のクリップ戻し
- `packages/frontend/test/mediaRecorder/playRecording.test.ts`
  - 音声なし再生、TILE 描画と終了時クリア

検証コマンド:

```bash
pnpm -F backend build
pnpm -F backend test -- --run
pnpm -F frontend exec tsc --noEmit
pnpm -F frontend test -- --run
pnpm -F frontend build
```

---

## 5. 制約・既知の挙動

- モード ON 時点で既に鳴っている逆側のサイン波は、要件どおりそのまま残る。
- サイン波は既存仕様どおり 1 端末 1 本。`TWICE` / `HALF` の移設先候補が
  すべて既に別サイン波で埋まっている場合、候補の 1 台を上書きする。
- `SIMULATE` / `METRONOME` / `CLICK` などは本モードの対象外。
- クライアントローカルで完結する `\` キー BASS や `/counter` のローカル
  サイン波など、サーバー経由でない発音は対象外。
- `RANDOM RATE` によりチャンクごとに実効サンプルレートが変わると、
  必要側もチャンクごとに切り替わり得る。
- 既存の `TILE` / `FLOATING` モードとは併用可能。プロジェクトモード ON 中は
  `streamState.tile` / `streamState.floating` が OFF でも project 端末への
  TILE 送出が有効になる。
