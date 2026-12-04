# happy / surprised 表情 / WEBRTC コマンドによる WebRTC 通話

`faceDetectScenario` で `expression === "happy"` または `"surprised"` を検出したとき、
または端末で `WEBRTC` コマンドを入力したときに、**開始端末**と**ランダムに選んだもう1台**の間で
1 対 1 の WebRTC 通話を開始する機能の実装説明。

`<index> WEBRTC`（例: `2 WEBRTC`）を入力した場合は、コマンドを入力した端末と
指定 index の端末の間で通話する。指定 index が入力端末自身の場合は、
通常の `WEBRTC` と同じくランダムな相手を選ぶ。

- メディアは端末間の P2P。サーバは `offer` / `answer` / ICE candidate を転送するだけで、
  映像・音声の中継は行わない。
- シグナリングは既存の `/ws`（`SocketFacade` / `IoFacade`）に新しいメッセージを追加する。
- **TURN は使用しない。STUN も設定しない**（ICE サーバなし）。同一 LAN 内での利用を前提とする。
- 顔認識由来の通話は `faceDetectScenario` の60秒ガード終了時に終了する。
  `WEBRTC` コマンド由来の通話は自動終了せず、再入力・`STOP`・切断・置換で終了する。
- `happy` / `surprised` の認識時は WebRTC 通話に加えて CHAT も開始する。
  `neutral` と負の4表情は WebRTC を開始せず、CHAT と PLAYBACK を開始する。

---

## 参加端末

| 役割 | 端末 | 説明 |
|---|---|---|
| offerer | 検出端末 / `WEBRTC` コマンド入力端末 | 通話を開始した端末。offer を作成する。 |
| answerer | ランダムなもう1台 / `<index> WEBRTC` で指定した端末 | `clientState.client` から選ぶ。answer を作成する。 |

answerer の候補からは次を除外する。

- 開始端末自身
- `clientState.client[id].snowLeopard === true`
- `clientState.client[id].stream === false`（noStream 端末）

`<index> WEBRTC` で指定された端末がこれらの条件に該当する場合は、
ランダムで別の端末を選ばず通話を開始しない。指定 index が入力端末自身の場合は、
通常のランダム選択に戻す。

候補がいない場合は通話を開始しない（ログのみ）。通話は同時に1件だけ保持する。
既存の通話がある状態で `startWebRtcCall` が呼ばれた場合は、
`endWebRtcCall("replaced")` で旧通話を閉じてから開始する。

通話は発生元 `origin`（`faceDetect` / `command`）を持つ。顔認識の60秒ガード終了は
`endWebRtcCallIfOrigin("faceDetect", "guard")` で faceDetect 由来の通話だけを終了し、
`WEBRTC` コマンド由来の通話は維持する。

---

## ライフサイクル

```
【happy / surprised 検出】
happy / surprised 検出
  └─ faceDetectScenario
       ├─ execStop / recordEmit
       ├─ startWebRtcCall(detectedClientId, "faceDetect")
       │    ├─ answerer をランダム選択
       │    ├─ webRtcCallStartFromServer を両端末へ送信
       │    └─ offerer が offer を作成
       ├─ startChat(detectedClientId)   … CHAT も開始
       └─ 60秒ガード開始
            └─ 60秒後: execStop("all") → endWebRtcCallIfOrigin("faceDetect", "guard")

【WEBRTC コマンド】
WEBRTC 入力
  └─ receiveEnter → execEnter → execWebRtcCommand(id)
       ├─ 入力端末が参加中の通話あり → endWebRtcCall("hangup")
       └─ なければ startWebRtcCall(id, "command")
            └─ answerer 選択 → 両端末へ call start → offerer が offer 作成

【番号指定 WEBRTC コマンド】
2 WEBRTC 入力
  └─ receiveEnter → splitSpace → execWebRtcCommand(id, 2)
       ├─ 指定 index が入力端末自身 → ランダムな相手を選ぶ
       ├─ 指定端末が SnowLeopard / noStream / 未登録 → エラー
       └─ 通話中なら置換 → startWebRtcCall(id, "command", targetId)

【STOP】
STOP 入力（STOP / STOP ALL / Escape / 予約 STOP など）
  └─ execStopCommand → execStop → endWebRtcCall("stop")
```

終了理由（`webRtcCallEndFromServer.reason`）:

| reason | 契機 |
|---|---|
| `guard` | faceDetect 由来の通話が60秒ガード終了 |
| `peer-disconnected` | 参加端末の WebSocket 切断 |
| `hangup` | `WEBRTC` コマンド再入力、またはクライアントからの `webRtcCallEndFromClient` |
| `stop` | `STOP` コマンド（全停止） |
| `replaced` | 新しい通話開始時に旧通話を閉じた |

`STOP` は `STOP` / `STOP ALL` / `Escape` / 予約 STOP / タイマー STOP で、
`execStopCommand` が停止処理の後に `endWebRtcCall("stop")` を呼ぶ。
`STOP CHAT` / `STOP PLAYBACK` / `STOP STREAM` などの部分停止は通話を終了しない。

`WEBRTC` コマンド由来の通話は自動終了しない。入力端末が再度 `WEBRTC` を入力する、
参加端末が切断する、別の通話で置換される、またはクライアントが接続失敗を検知するまで継続する。
answer が返らない場合のタイムアウトもない。

---

## WEBRTC コマンド

端末で `WEBRTC` と入力して Enter すると、`charFromClient` → `receiveEnter` →
`execEnter` の順で処理される。`2 WEBRTC` のように先頭に index を付けると、
`receiveEnter` のスペース判定から `splitSpace` に入り、`execWebRtcCommand(id, 2)`
が呼ばれる。`<index> WEBRTC` は通常の `<index> <cmd>`（指定端末にコマンドを実行）
とは異なり、**コマンド入力端末と指定 index の端末を通話させる**特別扱い。

- `WEBRTC` は入力端末を offerer、ランダムなもう1台を answerer にして通話を開始する。
- `<index> WEBRTC` は入力端末を offerer、指定 index の端末を answerer にする。
  指定 index が入力端末自身の場合はランダムな相手を選ぶ。
- `WEBRTC` の再入力時、入力端末が現在の通話に参加していればその通話を終了する（トグル）。
- 番号指定ありで入力端末が通話中の場合は、現在の通話を終了して指定相手に置換する。
- 入力端末が参加していない通話がある場合は、その通話を `replaced` で終了して
  新しい通話を開始する。
- `STOP` コマンド（`STOP` / `STOP ALL` / `Escape` / 予約 STOP / タイマー STOP）でも
  通話を終了する（理由 `stop`）。`STOP CHAT` などの部分停止では終了しない。
- 未登録端末、`stream: false` の端末、相手候補がいない場合は開始しない。
  番号指定の場合、指定端末が未登録 / SnowLeopard / noStream なら開始しない。
- 応答（入力端末へ `stringEmit`）:
  - `WEBRTC: calling`（ランダム相手）
  - `WEBRTC: calling 2`（指定 index の相手）
  - `WEBRTC: ended`
  - `WEBRTC: no peer available`
  - `WEBRTC: no stream client`
  - `WEBRTC: client is not registered`
  - `WEBRTC: client 9 is not registered`（指定 index が存在しない）
  - `WEBRTC: target is not available`（SnowLeopard）
  - `WEBRTC: target has no stream`（noStream）
  - `WEBRTC: invalid argument`（`2 WEBRTC 3` など余分な引数）
- `helpList` に `WEBRTC` の説明を追加している。
- 自動終了はしない。faceDetect の60秒ガードはコマンド通話を終了しない。

---

## シグナリングプロトコル

### サーバー → クライアント

| イベント | データ | 説明 |
|---|---|---|
| `webRtcCallStartFromServer` | `{ callId, peerId, role }` | 通話開始。`role` は `offerer` / `answerer`。`peerId` は相手端末 ID。 |
| `webRtcOfferFromServer` | `{ callId, from, offer }` | offerer の offer を answerer へ転送。 |
| `webRtcAnswerFromServer` | `{ callId, from, answer }` | answerer の answer を offerer へ転送。 |
| `webRtcIceFromServer` | `{ callId, from, candidate }` | ICE candidate を相手へ転送。 |
| `webRtcCallEndFromServer` | `{ callId, reason }` | 通話終了。 |

### クライアント → サーバー

| イベント | データ | 説明 |
|---|---|---|
| `webRtcOfferFromClient` | `{ callId, to, offer }` | offerer だけが送信可能。`to` は answerer。 |
| `webRtcAnswerFromClient` | `{ callId, to, answer }` | answerer だけが送信可能。`to` は offerer。 |
| `webRtcIceFromClient` | `{ callId, to, candidate }` | 相手端末へ ICE candidate を送る。 |
| `webRtcCallEndFromClient` | `{ callId }` | 通話終了要求。 |

サーバは `callId` と参加者を照合し、次を満たさないメッセージは破棄する。

- `callId` が現在の通話と一致する
- 送信元が offerer / answerer のいずれか
- offer は offerer → answerer、answer は answerer → offerer
- ICE は相手端末宛て

SDP は `{ type: string, sdp?: string }`、ICE candidate は
`RTCIceCandidateInit`（`candidate` は文字列）として検証する。

---

## バックエンド実装

### `packages/backend/src/webRTC/callSession.ts`

- `activeCall` に `{ callId, offererId, answererId, origin }` を1件だけ保持する（in-memory）。
  `origin` は `faceDetect` / `command`。
- `startWebRtcCall(initiatorId?, origin = "faceDetect", targetId?)`:
  - 開始端末が未登録なら何もせず `null` を返す。
  - `targetId` があればその端末を answerer にする。`targetId` が開始端末自身なら
    ランダム選択にフォールバックする。`targetId` が通話不可なら別の相手を選ばず
    `null` を返す。
  - `targetId` がなければ、SnowLeopard / noStream / 自分自身を除いた中から
    ランダムに answerer を選ぶ。
  - 両端末へ `webRtcCallStartFromServer` を送り、開始した通話を返す
    （コマンドの応答判定に使用）。
- `relayWebRtcOffer` / `relayWebRtcAnswer` / `relayWebRtcIce`:
  - 参加者・向きを検証して相手端末へ転送する。
- `endWebRtcCall(reason)`:
  - 両端末へ `webRtcCallEndFromServer` を送り、`activeCall` を破棄する。
- `endWebRtcCallIfOrigin(origin, reason)`:
  - `activeCall.origin` が一致する場合だけ終了する（顔認識ガード用）。
- `handleWebRtcDisconnect(id)`:
  - 参加端末の切断時に `peer-disconnected` で終了する。
- `endWebRtcCallFromClient(from, callId)`:
  - クライアントの終了要求を検証して `hangup` で終了する。

### `packages/backend/src/scenario/faceDetectScenario.ts`

- `happy` / `surprised` ケースで `startWebRtcCall(detectedClientId, "faceDetect")` を呼ぶ。
- 同じケースで `startChat(detectedClientId)` を呼び、CHAT も開始する。
- 60秒ガードの `finally` で `endWebRtcCallIfOrigin("faceDetect", "guard")` を呼ぶ。
  コマンド由来の通話は終了しない。

### `packages/backend/src/cmd/execStop.ts`

- `execStopCommand(source, target?, client?)` を追加。
  `execStop` の後に `endWebRtcCall("stop")` を呼ぶ STOP コマンド専用の入口。
- `receiveEnter`（`STOP`）、`charProcess`（Escape）、`splitStop`（`STOP ALL`）、
  `splitPlus`（`STOP`）、`execCmd`（STOP）、`execSchedule`（予約 STOP）が使用する。
- 顔認識シナリオ内部の `execStop` はこの関数を使わない。顔認識の60秒ガードが
  `WEBRTC` コマンド由来の通話を終了しないようにするため。

### `packages/backend/src/stream/timerCmd.ts`

- タイマー STOP でも `endWebRtcCall("stop")` を呼ぶ。

### `packages/backend/src/cmd/receiveEnter.ts` / `cmd/execEnter.ts`

- `receiveEnter` のコマンド判定に `WEBRTC` を追加し、`execEnter` へ渡す。
- `execEnter` の `WEBRTC` 分岐は `execWebRtcCommand(id)` を呼ぶ。
- `execWebRtcCommand(id, targetIndex?)`:
  - `targetIndex` 未指定時は従来どおりトグル / ランダム開始。
  - `targetIndex` 指定時は `index` から端末 ID を解決し、自分自身ならランダム、
    通話不可ならエラー、それ以外は `startWebRtcCall(id, "command", targetId)`。
  - 通話中でも番号指定時は置換する（`startWebRtcCall` 内で `replaced`）。
  - 開始・終了・エラーを入力端末へ `stringEmit` する。

### `packages/backend/src/cmd/splitSpace/index.ts`

- `receiveEnter` はスペースを含む入力を `splitSpace` へ渡す。
- `<index> WEBRTC` を通常の `<index> <cmd>` より先に判定し、
  `execWebRtcCommand(source, index)` を呼ぶ。
- 引数が余分にある場合は `WEBRTC: invalid argument` を返す。

### `packages/backend/src/states.ts`

- `helpList` に `WEBRTC` の説明を追加。

### `packages/backend/src/socket/wsServer.ts`

- `webRtcOfferFromClient` / `webRtcAnswerFromClient` / `webRtcIceFromClient` /
  `webRtcCallEndFromClient` を受信し、`callSession` へ渡す。
- WebSocket 切断時に `handleWebRtcDisconnect(id)` を呼ぶ。

### `packages/backend/src/socket/validateMessage.ts`

- `isSdpDescription` / `isIceCandidate` でシグナリングのペイロードを検証する。

---

## フロントエンド実装

### `packages/frontend/src/webRTC/callClient.ts`

- `initWebRtcCall()` を `socket()` の先頭で一度だけ呼び、`SocketFacade` に
  サーバー → クライアントの5イベントを登録する。
- `streamState.stream`（`initialize()` で取得済みのカメラ・マイク）を
  `RTCPeerConnection.addTrack` で送信する。既存のストリームは停止しない。
- `RTCPeerConnection` は `{ iceServers: [] }`（STUN/TURN なし）で生成する。
- `onicecandidate` で `webRtcIceFromClient` を送信する（trickle ICE）。
- offer / answer 受信時に remote description を設定し、remote description 設定前に
  届いた ICE candidate はキューに積んでから `addIceCandidate` する。
- `ontrack` で受信トラックを `MediaStream` に追加し、`#callVideo` に表示する。
- `webRtcCallEndFromServer` / WebSocket 切断 / 接続失敗で PC を閉じ、表示を消す。
- `flagState.mute` の変更に追従して `#callVideo.muted` を切り替える。

### 表示

- `packages/frontend/html/index.html` / `snowleopard.html` に
  `<video id="callVideo" autoplay playsinline>` を追加。
- `packages/frontend/public/client.css` で `#callVideo` を通話中だけ
  全画面（`position: fixed; width: 100vw; height: 100vh; object-fit: cover; z-index: 100`）
  に表示する。クラス `active` の付け外しで表示を制御する。
- 相手映像のみを全画面表示し、ローカル映像のプレビューは表示しない。

---

## タイムライン

```
【happy / surprised 検出】
T=0.00s   happy / surprised 検出 → faceDetectFromClient
T≈0.00s   faceDetectScenario: 全停止・録画要求
          startWebRtcCall: answerer 選択 → 両端末へ call start
          startChat: CHAT 開始（5秒後に宛先を全端末へ）
T≈0.00s   offerer: createOffer → offer 送信
T≈0.00s   answerer: offer 受信 → createAnswer → answer 送信
T≈0.1s〜  ICE candidate 交換 → P2P 確立
T≈60.0s   endWebRtcCallIfOrigin("faceDetect", "guard") → 両端末へ call end

【WEBRTC コマンド】
T=0.00s   WEBRTC 入力 → execEnter → startWebRtcCall(id, "command")
T≈0.00s   offerer: createOffer → offer 送信
T≈0.00s   answerer: offer 受信 → createAnswer → answer 送信
T≈0.1s〜  ICE candidate 交換 → P2P 確立
T=n       WEBRTC 再入力 / 切断 / 置換で終了

【番号指定 WEBRTC コマンド】
T=0.00s   2 WEBRTC 入力 → splitSpace → execWebRtcCommand(id, 2)
          → startWebRtcCall(id, "command", targetId)
T≈0.00s   offerer: createOffer → offer 送信
T≈0.00s   answerer: offer 受信 → createAnswer → answer 送信
T≈0.1s〜  ICE candidate 交換 → P2P 確立
T=n       再入力 / 切断 / 別の通話で置換されて終了
```

---

## 制約・留意点

- **同一 LAN 前提**: STUN/TURN がないため、異なる NAT 配下の端末同士では接続できない。
- **1通話のみ**: `activeCall` は1件。顔認識由来は60秒ガードで制限されるが、`WEBRTC` コマンドは任意のタイミングで開始・終了できる。
- **コマンド通話は自動終了しない**: `WEBRTC` 再入力・`STOP`・切断・置換・接続失敗まで継続する。
- **answer 待ちのタイムアウトなし**: answerer が応答しない場合、顔認識由来はガード終了まで、コマンド由来は再入力・切断まで保持される。
- **WS 再接続で通話は終了**: SocketFacade の自動再接続では通話は復元しない。
- **SnowLeopard / noStream は answerer 候補外**: offerer 側は検出端末 / コマンド入力端末。`WEBRTC` コマンドは `stream: false` の端末では開始しない。`<index> WEBRTC` で指定した端末が SnowLeopard / noStream の場合も開始しない（ランダムで別の相手を選ばない）。
- **メディアのサーバ中継なし**: サーバはシグナリングのみ。TURN も werift も使わない。
- **テスト範囲**: `callSession` の開始・候補除外・中継ルート・終了・切断・origin フィルタ
  （`test/webRTC/callSession.test.ts`）、`faceDetectScenario` の happy / surprised 分岐と
  ガード終了時の終了（`test/scenario/faceDetectScenario.test.ts`）、
  `WEBRTC` コマンドの開始・トグル・エラー（`test/cmd/execEnter.test.ts`）、
  番号指定の解決・自分指定・通話不可・置換（`test/cmd/execEnter.test.ts` / `test/webRTC/callSession.test.ts`）、
  `<index> WEBRTC` の振り分け（`test/cmd/splitSpace/splitSpace.test.ts`）、
  `receiveEnter` の振り分け（`test/cmd/receiveEnter.test.ts`）、
  `execStopCommand` の停止 + 通話終了（`test/cmd/execStopCommand.test.ts`）、
  `isSdpDescription` / `isIceCandidate`（`test/socket/validateMessage.test.ts`）。
  WebRTC の実接続はブラウザ依存のため自動テストしない。

---

## 関連ファイル

### バックエンド

- `packages/backend/src/webRTC/callSession.ts` — 通話セッション・中継・終了
- `packages/backend/src/scenario/faceDetectScenario.ts` — happy / surprised 時の通話開始 / ガード終了時の終了
- `packages/backend/src/cmd/receiveEnter.ts` — `WEBRTC` のコマンド判定
- `packages/backend/src/cmd/splitSpace/index.ts` — `<index> WEBRTC` の振り分け
- `packages/backend/src/cmd/execEnter.ts` — `WEBRTC` の開始 / トグル / 番号指定 / 応答
- `packages/backend/src/states.ts` — `helpList` の `WEBRTC` 説明
- `packages/backend/src/socket/wsServer.ts` — シグナリング受信・切断処理
- `packages/backend/src/socket/ioEmit.ts` — `webRtc*` 送信関数
- `packages/backend/src/socket/validateMessage.ts` — SDP / ICE の検証

### フロントエンド

- `packages/frontend/src/webRTC/callClient.ts` — RTCPeerConnection・シグナリング・映像表示
- `packages/frontend/src/socket.ts` — `initWebRtcCall()` の呼び出し
- `packages/frontend/html/index.html` / `snowleopard.html` — `#callVideo`
- `packages/frontend/public/client.css` — 全画面オーバーレイ
