# Frontend テストドキュメント

## 概要

`packages/frontend/` に対する vitest ベースの単体テスト。

- **テストランナー**: vitest 4.1.12（リポジトリルートの devDependency）
- **対象**: `packages/frontend/src/**` 配下で「値を返す純粋関数」と「値を返す state 依存関数」（純粋に近い計算ロジック）。GAIN UI は最小のDOMスタブで初期化・イベント・送信内容を検証します。
- **対象外**: 実ブラウザのDOM描画 / Web Audio API / Canvas / WebSocket / WebRTC / face-api.js / vosk-browser / MediaStream など、ブラウザ API に深く結合した関数。これらは戻り値を持たない / `void` の関数も多く、本テストではスコープ外。
- **テスト規模**: 25 ファイル / 137 ケース（すべて合格）

実行コマンド:
```bash
pnpm -F frontend test
# または
pnpm -F frontend exec vitest run
```

## 設定ファイル

### `packages/frontend/vitest.config.ts`
- `include: ["test/**/*.test.ts"]`
- `globals: true`
- `environment: "node"` — `jsdom` パッケージ未インストールのため Node 環境で動かす。必要な `window`/`WebSocket` は setup でスタブ化。
- `setupFiles: ["./test/setup.ts"]`

### `packages/frontend/test/setup.ts`
- Node には `window` が無いため、`globalThis.window = globalThis` のエイリアスを張り、最小限の `window.location` を生やす。これで `window.setInterval` など `window` 経由の API が透過的に Node の同名関数に解決される。
- `WebSocket` は `SocketFacade.ts` の class 定義を import するためだけの最小スタブ。本テストの対象（`serialize` / `deserialize` モジュール関数）は WebSocket に触れない。

## テスト方針

| 区分 | 取り扱い |
|---|---|
| 純粋関数 | そのまま import してテスト |
| state 依存関数 | `vi.mock("../../src/state", ...)` などで state を差し替え |
| ブラウザ API 依存（DOM/Canvas/Web Audio/WebRTC/face-api 等） | テスト対象外 |
| ローカル（非 export）純粋関数 | source 側に `export` を追加して個別テスト |
| ケース数 | ハッピーパス + 主要なエッジケース 数件 |
| ファイル単位 | 1 関数 = 1 テストファイル（`<funcName>.test.ts`） |

タイマーは `vi.useFakeTimers()`、`Math.random` は `vi.spyOn(Math, "random").mockReturnValue(...)` で固定。

## ソース側の変更（テストのため `export` を追加）

純粋なローカルヘルパーをテスト対象にするため以下を export 化:

- `src/socket/SocketFacade.ts` → `serialize` / `deserialize`
- `src/webaudio/sound/bass.ts` → `setBassNote`

## テストファイル一覧

### PURE 関数

| テストファイル | 対象関数 | ソース | ケース内容 |
|---|---|---|---|
| `test/faceApi/tracking.test.ts` | `updateFaceTracks` / `takeFaceDetectPayload` / `iou` | `src/faceApi/tracking.ts` | IoU / 200ms継続で確定 / 同顔のマッチング / 複数顔バッチ / 1トラック1回通知 / 代表顔の表情変化で再通知 / 通知間隔内の変化は最新のみ / 代表顔以外の変化では再通知しない / 送信間隔 / 消失後の再検知 / 最大8顔 |
| `test/socket/SocketFacade/class.test.ts` | `SocketFacade` | `src/socket/SocketFacade.ts` | 接続時購読 / on→handler / connected で id 保存 / OPEN 時のみ emit / 指数バックオフ再接続 / close で停止 / connect 即時再接続 / disconnect 通知 |
| `test/socket/SocketFacade/serialize.test.ts` | `serialize` | `src/socket/SocketFacade.ts` | { type, data } JSON 化 / ArrayBuffer マーカ変換 / ネスト ArrayBuffer / data=undefined / 8KB を超える ArrayBuffer (CHUNK 境界) |
| `test/socket/SocketFacade/deserialize.test.ts` | `deserialize` | 同上 | 通常 JSON / __type=ArrayBuffer 復元（バイト一致） / ネスト ArrayBuffer / serialize→deserialize ラウンドトリップ |
| `test/webaudio/sound/setBassNote.test.ts` | `setBassNote` | `src/webaudio/sound/bass.ts` | 確率テーブルの境界値（0/0.45/0.6/0.8/0.95）/ 戻り値が許容セットに含まれることを random 全範囲で確認 |
| `test/mediaRecorder/supportedContainers.test.ts` | `supportedContainers` | `src/mediaRecorder/recorder.ts` | WebM が使えれば WebM のみ / WebM 不可で Ogg へフォールバック / 両方不可で空配列 / MediaRecorder 無しで空配列 |
| `test/util/bpmCalc.test.ts` | `millisecondsPerBar` / `secondsPerEighthNote` / `millisecondsPerBeat` | `src/util/bpmCalc.ts` | 4拍のms / 8分音符の秒 / 1拍のms / BPM<=0 は例外 |

### STATE_READ 関数（`vi.mock` で state を差し替え）

| テストファイル | 対象関数 | ソース | ケース内容 |
|---|---|---|---|
| `test/quantize/quantizeStop.test.ts` | `quantizeStop` | `src/quantize/quantizeStop.ts` | interval を停止し intervalFlag と各 stream の flag を false にする / interval=null でも壊れない / clearInterval 呼び出し確認 |
| `test/quantize/quantizeFromServer.test.ts` | `quantizeFromServer` / `refreshQuantizeInterval` / `playPendingQuantizeChunk` | `src/quantize/quantizeFromServer.ts` | flag/beat 反映 / EMPTY・UPLOAD 追加の未知 stream を登録 / ON→OFF で streamChunk 破棄と CHAT の chatReq / 初回チャンク即再生（pending 消費・flag false 時は再生しない） / 稼働中は再アームしない / 全 false で停止 / BPM 変更の位相保持再アーム |
| `test/quantize/bpmFromServer.test.ts` | `bpmFromServer` | `src/quantize/bpmFromServer.ts` | ストリーム指定で bar 更新と `refreshQuantizeInterval(true)` / METRONOME は metronome のみ / MODULATION は何もしない / source 非配列は return |
| `test/quantize/quantizeParamFromServer.test.ts` | `quantizeParamFromServer` | `src/quantize/quantizeParamFromServer.ts` | 対象 stream の beat のみ反映（flag 不変） / 未知 stream は flag=false で追加 / streams 外・data なしは更新しない / CHAT beat の canvas 表示 |
| `test/ui/gainUI.test.ts` | `initGainUI` / `toggleGainUI` / `hideGainUI` / `setGainUI` | `src/ui/gainUI.ts` | 10項目の初期化 / 同期前の無効化 / 値の反映 / 変更キーだけの部分送信 / 範囲外クランプ / CLICK の change 発音 / 表示トグル / 非表示 / 不正値のフォールバック |
| `test/ui/textInput.test.ts` | `keyDown` | `src/textInput.ts` | GAIN + Enter でUIトグルと入力クリア / Escape でUI非表示と入力クリア |
| `test/stream/loop/loopToggle.test.ts` | `loopToggle` / `loopClear` | `src/stream/loop/loopToggle.ts` | 追加 / トグル削除 / 必ず削除 / 未登録 stream の初期化 |
| `test/stream/loop/loopPlay.test.ts` | `loopPlay` | `src/stream/loop/loopPlay.ts` | 対象でも flag=false なら再生しない / flag=true なら streamPlay |
| `test/stream/play/playFaceDetectBuffer.test.ts` | `playFaceDetectBuffer` | `src/stream/play/playFaceDetectBuffer.ts` | バッファ無しは何もしない / 保持中の音声+映像を CHAT として streamPlay / AudioContext 無しは 44100Hz 扱い |
| `test/stream/play/playFaceDetectStreamBuffer.test.ts` | `playFaceDetectStreamBuffer` | `src/stream/play/playFaceDetectStreamBuffer.ts` | 保存バッファ無しは何もしない / 指定 `source` の保存バッファを `streamPlay("STREAM", ...)` / 指定 `source` が無ければ何もしない / `source` 未指定時は `faceDetectStreamBuffers` から Math.random で1件選択 |
| `test/stream/socketFromServer/recordReqFromServer.test.ts` | `recordReqFromServer` | `src/stream/socketFromServer/recordReqFromServer.ts` | 古いタイマーが新しい録画を落とさない / 不正 timeout は無視 |
| `test/webaudio/mute.test.ts` | `mute` | `src/webaudio/mute.ts` | muteGain を 0 へ / 1 へ戻す / 初期化前でも状態更新 |
| `test/webaudio/params/applyGlobalGain.test.ts` | `applyGlobalGain` ほか | `src/webaudio/params/applyGlobalGain.ts` | ミックスバスへの即時適用 / クランプ / 非数値スキップ / 個別キー / METRONOME / 未初期化時 |
| `test/state/muteState.test.ts` | `onMuteChange` / `emitMuteChange` | `src/state/muteState.ts` | 通知 / 複数リスナー / 解除後の非通知 |
| `test/quantize/quantizeStream.test.ts` | `ensureQuantizeStream` | `src/quantize/quantizeStream.ts` | 未知 stream の flag=false 登録 / beat 指定 / 既存参照を返す |
| `test/ui/textInputBranches.test.ts` | `keyDown` | `src/textInput.ts` | 通常文字 / Enter・VOICE / keyCode フォールバック / BASS / nosound / counter クールダウン |
| `test/socket/socketHandler.test.ts` | `socket()` | `src/socket.ts` | 主要イベント登録 / connected / cmdFromServer / loopToggle・loopClear / mute / clientSettings / bpm・quantize / chatFromServer / streamFromServer / playFaceDetectChatFromServer / playFaceDetectStreamFromServer は `{ source }` を渡して保存バッファ再生 / faceDetectStreamBufferFromServer は再生せずストリーム別に1バッファ保存 |
| `test/cmd/cmdFromServer.test.ts` | `cmdFromServer` | `src/cmd/cmdFromServer.ts` | `silent` の停止で表示なし・画面消去・音声停止 / 通常の停止で `STOP ...` 表示 / `silent` の開始でも表示なし |
| `test/webaudio/sound/globalGainChannels.test.ts` | `sinewave` / `feedback` / `feedbackLevel` / `whitenoise` / `bass` / `simulate` | `src/webaudio/sound/*` | 発音中/停止の切り替えが active GainNode のみを変更 / counterbalance の相対値変換 |
| `test/webaudio/sound/metronome.test.ts` | `metronome` | `src/webaudio/sound/metronome.ts` | 各tickで最新のグローバル音量を使用 |
| `test/voice/voice.test.ts` | `voice` | `src/voice.ts` | 中央パンは speechSynthesis / パンありは `/api/voice` を Web Audio で再生 / 英語の女性音声優先 / MUTE 中は発話しない / MASTER を音量へ反映 / 失敗時は speechSynthesis にフォールバック |

## 共通テクニック

### state のモック差し替え
```ts
vi.mock("../../src/state", () => ({
  quantizeState: { flag: false, bar: 0, /* ... */ },
}));
import { quantizeStop } from "../../src/quantize/quantizeStop";
import { quantizeState } from "../../src/state";
// テスト内で quantizeState.bar = 500 のように書き込んで条件を作る
```

### `Math.random` の固定
```ts
vi.spyOn(Math, "random").mockReturnValue(0.45);
```

### モジュールスコープ state を持つ関数のテスト
`quantizeFromServer.ts` のようにモジュールスコープの状態（`pendingFirstPlay` / `lastTickAt`）を持つ関数は、`vi.hoisted` でモック参照を作り、`beforeEach` で `vi.resetModules()` → 動的 `import()` してモジュール状態をテストごとに初期化する:
```ts
const { quantizePlayMock, stateMock } = vi.hoisted(() => ({
  quantizePlayMock: vi.fn(),
  stateMock: { quantizeState: { /* ... */ }, /* ... */ },
}));
vi.mock("../../src/state", () => stateMock);
vi.mock("../../src/quantize/quantizePlay", () => ({ quantizePlay: quantizePlayMock }));

let mod: typeof import("../../src/quantize/quantizeFromServer");
beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  mod = await import("../../src/quantize/quantizeFromServer");
});
```
`vi.mock` ファクトリはホイストされるため、外側変数を参照する場合は必ず `vi.hoisted` を使う。

### `window` のタイマー制御
`test/setup.ts` で `globalThis.window = globalThis` を貼っているので、`vi.useFakeTimers()` で Node 側のタイマーを差し替えるだけで `window.setInterval` / `window.setTimeout` も同時に偽装される。

## スコープ外の関数

戻り値を持たない（`void`）か、ブラウザ API に深く結合しているため未テスト:

- **DOM / Canvas**: `canvasEvent/*`（`canvasSizing` / `flickering` / `initVideo` / `showImage` / `textPrint` / `eraseText` / `print` / `toBase64` 他）
- **Web Audio API**: `webaudio/sound/click` / `accelarateOsc` / `gpsOsc` / `webaudio/init/initAudio`（実AudioContext接続）。`bass` / `feedback` / `metronome` / `simulate` / `sinewave` / `whitenoise` / `applyGlobalGain` は state とモックノードで検証済み。
- **WebSocket / SocketFacade**: `connectWebSocket` / `cmdMessage` / `SocketFacade.{constructor,_connect,emit,connect}`（クラスメソッド）
- **MediaStream / Recording**: `recording/*` / `scriptProcessor/*` / `stream/init/initAudioStream` / `stream/play/playAudioStream` / `stream/play/streamPlay` / `stream/socketFromServer/*` / `stream/chatReq`
- **WebRTC / face-api**: `faceApi/index` / `initialize.ts` / `initializeSnowleopard.ts`（`faceApi/tracking` の純粋関数はテスト対象）
- **navigator API**: `gps/index`（Geolocation） / `sensor/index`（DeviceMotionEvent）
- **その他**: `voice/index`（未使用の speechSynthesis ヘルパー。`voice.ts` 本体は `test/voice/voice.test.ts` でテスト） / `clientMode/clockMode` / `socket.ts` / `cmd/*` / `quantize/quantizePlay` / `quantize/old_setQuantize`

これらは E2E もしくは結合テスト（実ブラウザを伴う）の対象とすることを推奨。
