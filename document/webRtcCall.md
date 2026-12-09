# happy / surprised 表情 / WEBRTC コマンドによる WebRTC 通話

`receiveFaceDetectResult` で `expression === "happy"` または `"surprised"` を検出したとき、
または端末で `WEBRTC` コマンドを入力したときに、**開始端末**と**ランダムに選んだもう1台**の間で
1 対 1 の WebRTC 通話を開始する機能の実装説明。

`<index> WEBRTC`（例: `2 WEBRTC`）を入力した場合は、コマンドを入力した端末と
指定 index の端末の間で通話する。指定 index が入力端末自身の場合は、
通常の `WEBRTC` と同じくランダムな相手を選ぶ。

- メディアは端末間の P2P。サーバは `offer` / `answer` / ICE candidate を転送するだけで、
  映像・音声の中継は行わない。
- シグナリングは既存の `/ws`（`SocketFacade` / `IoFacade`）に新しいメッセージを追加する。
- **TURN は使用しない。STUN も設定しない**（ICE サーバなし）。同一 LAN 内での利用を前提とする。
- 顔認識由来の通話は、検出停止（2回連続失敗または通知途絶）から5秒後に終了する。
  `WEBRTC` コマンド由来の通話は自動終了せず、再入力・`STOP`・切断・置換・タイムアウトで終了する。
- `happy` / `surprised` の認識時は WebRTC 通話を即時開始し、5秒後に CHAT も開始する。
  `neutral` と負の4表情は WebRTC を開始せず、CHAT と PLAYBACK を開始する。
- `WEBRTC` コマンド由来の通話は、answerer が承諾するまで answer を返さない。
  承諾するまで answerer 側では RTCPeerConnection もローカルトラックも作成しない。
  `happy` / `surprised` の顔認識由来だけは従来どおり自動応答する。
- 開始から15秒以内に answer が届かない場合は `timeout` で両端末を終了する。
- WebSocket は30秒間隔の ping/pong で死活監視し、pong が返らない接続は切断扱いにする。
- 通話中は最背面の全画面映像を表示する。
  自動再生が拒否された場合は警告をログするだけで、通話状態は維持する。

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

候補がいない場合は通話を開始しない（ログのみ）。このとき既存の通話は維持する。
通話は同時に1件だけ保持する。既存の通話がある状態で、新しい相手が確定した
`startWebRtcCall` が呼ばれた場合は `endWebRtcCall("replaced")` で旧通話を閉じてから開始する。

通話は発生元 `origin`（`faceDetect` / `command`）を持つ。顔認識の検出停止から5秒後の停止動作は
`endWebRtcCallIfOrigin("faceDetect", "guard")` で faceDetect 由来の通話だけを終了し、
`WEBRTC` コマンド由来の通話は維持する。

---

## ライフサイクル

```
【happy / surprised 検出】
happy / surprised 検出
  └─ receiveFaceDetectResult → シナリオ開始
       ├─ recordEmit   … 30チャンク録画要求（認識時は停止しない）
       ├─ startWebRtcCall(detectedClientId, "faceDetect")
       │    ├─ answerer をランダム選択
       │    ├─ webRtcCallStartFromServer を両端末へ送信
       │    ├─ 15秒の answer タイムアウトを開始
       │    ├─ faceDetect 由来なので answerer は自動応答
       │    └─ offerer が offer を作成 → answer 受信でタイムアウト解除
       ├─ startChat(detectedClientId)   … 5秒後に CHAT も開始
       └─ 検出結果の監視
            └─ 2回連続失敗（または通知途絶）から5秒後:
                 execStop("all") → endWebRtcCallIfOrigin("faceDetect", "guard")

【WEBRTC コマンド】
WEBRTC 入力
  └─ receiveEnter → execEnter → execWebRtcCommand(id)
       ├─ 入力端末が参加中の通話あり → endWebRtcCall("hangup")
       └─ なければ startWebRtcCall(id, "command")
            ├─ answerer 選択 → 両端末へ call start
            ├─ answerer は承諾/拒否を選択（拒否時は call end）
            ├─ 承諾後に answerer が local tracks を追加して answer
            └─ offerer が offer 作成

【番号指定 WEBRTC コマンド】
2 WEBRTC 入力
  └─ receiveEnter → splitSpace → execWebRtcCommand(id, 2)
       ├─ 指定 index が入力端末自身 → ランダムな相手を選ぶ
       ├─ 指定端末が SnowLeopard / noStream / 未登録 → エラー
       └─ 通話中なら置換 → startWebRtcCall(id, "command", targetId)

【STOP】
STOP 入力（STOP / STOP ALL / Escape / 予約 STOP など）
  └─ execStopCommand → execStop → endWebRtcCall("stop")

【タイムアウト・死活監視】
answer が15秒以内に届かない
  └─ endWebRtcCall("timeout") → 両端末へ webRtcCallEndFromServer

WebSocket の pong が30秒間隔の heartbeat で返らない
  └─ ws.terminate() → close ハンドラ → handleWebRtcDisconnect(id)
       └─ 通話中なら endWebRtcCall("peer-disconnected")
```

終了理由（`webRtcCallEndFromServer.reason`）:

| reason | 契機 |
|---|---|
| `guard` | faceDetect 由来の通話が検出停止の5秒後に終了 |
| `peer-disconnected` | 参加端末の WebSocket 切断（heartbeat による terminate を含む） |
| `hangup` | `WEBRTC` コマンド再入力、またはクライアントからの `webRtcCallEndFromClient` |
| `stop` | `STOP` コマンド（全停止） |
| `replaced` | 新しい通話開始時に旧通話を閉じた |
| `timeout` | 15秒以内に answer が届かなかった |

`STOP` は `STOP` / `STOP ALL` / `Escape` / 予約 STOP / タイマー STOP で、
`execStopCommand` が停止処理の後に `endWebRtcCall("stop")` を呼ぶ。
`STOP CHAT` / `STOP PLAYBACK` / `STOP STREAM` などの部分停止は通話を終了しない。

`WEBRTC` コマンド由来の通話は自動終了しない。入力端末が再度 `WEBRTC` を入力する、
参加端末が切断する、別の通話で置換される、またはクライアントが接続失敗を検知するまで継続する。
ただし、開始から15秒以内に answer が届かない場合は `timeout` で終了する。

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
- 自動終了はしない。faceDetect の検出停止による終了はコマンド通話を終了しない。

---

## シグナリングプロトコル

### サーバー → クライアント

| イベント | データ | 説明 |
|---|---|---|
| `webRtcCallStartFromServer` | `{ callId, peerId, role, origin }` | 通話開始。`role` は `offerer` / `answerer`、`origin` は `faceDetect` / `command`。`peerId` は相手端末 ID。`command` の answerer は承諾が必要。 |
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
| `webRtcCallEndFromClient` | `{ callId, to }` | 通話終了要求。`to` は現状サーバでは未使用。 |

サーバは `callId` と参加者を照合し、次を満たさないメッセージは破棄する。

- `callId` が現在の通話と一致する
- 送信元が offerer / answerer のいずれか
- offer は offerer → answerer、answer は answerer → offerer
- ICE は相手端末宛て

SDP は `{ type: "offer" | "answer", sdp: string }`、ICE candidate は
`RTCIceCandidateInit`（`candidate` は文字列）として検証する。

検証の上限:

- SDP: 64KiB、空文字は不正
- ICE candidate: 2KiB、`sdpMid` / `usernameFragment` は各256文字、
  `sdpMLineIndex` は0〜1024の整数
- `callId` / `to`: 1〜128文字

offer イベントには `type: "offer"`、answer イベントには `type: "answer"` だけを許可する。
不正なペイロードは転送せず、`console.warn` を出す。

シグナリングは通話ごとに `waiting-offer` → `waiting-answer` → `answered` の順に進める。
offer より前の answer、2回目の offer、2回目の answer は転送しない。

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
  - answerer を確定してから既存通話を `replaced` で閉じる。候補がいない場合は
    既存通話を維持する。
  - 両端末へ `webRtcCallStartFromServer` を送り、開始した通話を返す
    （コマンドの応答判定に使用）。ペイロードには `origin` を含め、
    answerer は `command` のときだけ承諾UIを出す。
  - 開始から `WEBRTC_ANSWER_TIMEOUT_MS`（15秒）以内に answer が来なければ
    `endWebRtcCall("timeout")` で終了する。answer の中継時にタイマーを解除する。
- `relayWebRtcOffer` / `relayWebRtcAnswer` / `relayWebRtcIce`:
  - 参加者・向きを検証して相手端末へ転送する。
  - offer / answer は通話ごとに1回だけ受け付ける
    （`waiting-offer` → `waiting-answer` → `answered`）。
- `endWebRtcCall(reason)`:
  - 両端末へ `webRtcCallEndFromServer` を送り、`activeCall` と answer タイマーを破棄する。
- `endWebRtcCallIfOrigin(origin, reason)`:
  - `activeCall.origin` が一致する場合だけ終了する（顔認識ガード用）。
- `handleWebRtcDisconnect(id)`:
  - 参加端末の切断時に `peer-disconnected` で終了する。
- `endWebRtcCallFromClient(from, callId)`:
  - クライアントの終了要求を検証して `hangup` で終了する。
- 共有型: `types/webRtcType.d.ts` の `webRtcCallType` / `webRtcSdpType` /
  `webRtcIceCandidateType` などを使う。

### `packages/backend/src/socket/webRtcMessage.ts`

- WebRTC のクライアント → サーバ 4イベントの入力検証と `callSession` への
  ルーティングを wsServer から分離する。
- `isSignalingId` / `isSdpDescription(value, expectedType)` / `isIceCandidate` で
  ペイロードを検証し、不正なら転送しない。
- イベント名は `socket/webRtcEvents.ts` の `WEBRTC_CLIENT_TO_SERVER` を使う。

### `packages/backend/src/socket/heartbeat.ts`

- 30秒間隔で接続中クライアントへ `ping()` を送る。
- 前回の ping に pong が返っていないクライアントは `terminate()` する。
- 切断時は通常の close ハンドラが走り、`handleWebRtcDisconnect` と
  `removeClientState` が実行される。

### `packages/backend/src/scenario/faceDetectScenario.ts`

- `happy` / `surprised` ケースで `startWebRtcCall(detectedClientId, "faceDetect")` を呼ぶ。
- 同じケースで、5秒後に `startChat(detectedClientId)` を呼び、CHAT も開始する。
- 検出停止（2回連続失敗または通知途絶）から5秒後の停止処理の `finally` で
  `endWebRtcCallIfOrigin("faceDetect", "guard")` を呼ぶ。コマンド由来の通話は終了しない。

### `packages/backend/src/cmd/execStop.ts`

- `execStopCommand(source, target?, client?)` を追加。
  `execStop` の後に `endWebRtcCall("stop")` を呼ぶ STOP コマンド専用の入口。
- `receiveEnter`（`STOP`）、`charProcess`（Escape）、`splitStop`（`STOP ALL`）、
  `splitPlus`（`STOP`）、`execCmd`（STOP）、`execSchedule`（予約 STOP）が使用する。
- 顔認識シナリオ内部の `execStop` はこの関数を使わない。顔認識の検出停止処理が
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

- WebRTC のクライアント → サーバ 4イベントは `handleWebRtcSignalMessage` へ渡し、
  検証と `callSession` への転送を行う。
- 接続時に heartbeat 用の `isAlive` を初期化し、`pong` 受信で更新する。
- 30秒間隔の heartbeat を開始し、pong が返らない接続を `terminate()` する。
- WebSocket 切断時に `handleWebRtcDisconnect(id)` を呼ぶ。

### `packages/backend/src/socket/validateMessage.ts`

- `isSdpDescription` / `isIceCandidate` / `isSignalingId` でシグナリングの
  ペイロードを検証する。SDP の `type` とサイズ、ID の長さを制限する。

---

## フロントエンド実装

### `packages/frontend/src/webRTC/callClient.ts`

- `initWebRtcCall()` を `socket()` の先頭で一度だけ呼び、`SocketFacade` に
  サーバー → クライアントの5イベントを登録する。socket が未準備の場合は
  `started` を立てず、後続の呼び出しで再試行できる。
- `origin: "command"` の answerer は、`webRtcCallStartFromServer` 受信時に
  画面中央へ `ACCEPT` / `REJECT` の確認UIを表示する。承諾までは
  `RTCPeerConnection` を作成せず、offer / ICE candidate は内部に保持する。
  拒否時は `webRtcCallEndFromClient` を送る。`origin: "faceDetect"` は自動応答する。
- `streamState.stream`（`initialize()` で取得済みのカメラ・マイク）を
  `RTCPeerConnection.addTrack` で送信する（command の answerer は承諾後）。
  既存のストリームは停止しない。
- `RTCPeerConnection` は `{ iceServers: [] }`（STUN/TURN なし）で生成する。
- `onicecandidate` で `webRtcIceFromClient` を送信する（trickle ICE）。
- offer / answer 受信時に remote description を設定し、remote description 設定前に
  届いた ICE candidate はキューに積んでから `addIceCandidate` する。
- `createOffer` / `setRemoteDescription` / `createAnswer` などの `await` の後は、
  `pc` と `callId` が処理開始時と同じか必ず確認する。通話の置換・終了と競合した
  古い処理が、新しい通話を `hangup` したり誤った offer を送ったりしない。
- セットアップ（`MediaStream` / `RTCPeerConnection` / `addTrack`）を `try/catch` で囲み、
  失敗時は `hangup("setup-failed")` でサーバへ終了を通知する。
- `connectionState` の `failed` / `closed`、`iceConnectionState` の `failed` で終了する。
  `disconnected` は5秒の猶予後にまだ `disconnected` なら終了する。
- `ontrack` で受信トラックを `MediaStream` に追加し、`#callVideo` に表示する。
- `webRtcCallEndFromServer` / WebSocket 切断 / 接続失敗で PC を閉じ、表示を消す。
- `flagState.mute` の変更に追従して `#callVideo.muted` を切り替える。
- `#callVideo.play()` が拒否された場合は警告をログする（再生用 UI は表示しない）。

### 表示

- `packages/frontend/html/index.html` / `snowleopard.html` に
  `<video id="callVideo" autoplay playsinline>` を追加。
- `packages/frontend/public/client.css` で `#callVideo` を通話中だけ
  全画面（`position: fixed; width: 100vw; height: 100vh; object-fit: cover; z-index: -1`）
  に表示する。`z-index: -1` でキャンバス群（`#bckcnvs` 0 / `#videoBufferCnvs` 1 / `#cnvs` 2 / `#faceCanvas` 3）より背面に敷く。クラス `active` の付け外しで表示を制御する。
- `#callVideo` は `pointer-events: none` にしてクリックを通す。
- 相手映像のみを最背面の全画面映像として表示し、ローカル映像のプレビューは表示しない。通話終了は `WEBRTC` コマンドの再入力・`STOP`・顔認識の検出停止・接続断で行う。

---

## タイムライン

```
【happy / surprised 検出】
T=0.00s   happy / surprised 検出 → faceDetectFromClient（detected: true）
T≈0.00s   receiveFaceDetectResult: 30チャンク録画要求（停止しない）
          startWebRtcCall: answerer 選択 → 両端末へ call start
T≈0.00s   offerer: createOffer → offer 送信
T≈0.00s   answerer: offer 受信 → createAnswer → answer 送信
T≈0.1s〜  ICE candidate 交換 → P2P 確立
T≈5.0s    startChat: CHAT 開始（さらに3秒後に宛先を全端末へ）
T≈8.0s    CHAT の宛先を全端末へ拡大
T≈15.0s   answer が届かない場合: endWebRtcCall("timeout") → 両端末へ call end
T_loss+ε  検出ループの失敗通知が2回連続（または通知が10秒途絶）
T_loss+5s endWebRtcCallIfOrigin("faceDetect", "guard") → 両端末へ call end

【WEBRTC コマンド】
T=0.00s   WEBRTC 入力 → execEnter → startWebRtcCall(id, "command")
T≈0.00s   offerer: createOffer → offer 送信
T≈0.00s   answerer: offer 受信 → createAnswer → answer 送信
T≈0.1s〜  ICE candidate 交換 → P2P 確立
T+15s     answer が届かない場合: endWebRtcCall("timeout") → 両端末へ call end
T=n       WEBRTC 再入力 / 切断 / 置換 / STOP で終了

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
- **1通話のみ**: `activeCall` は1件。顔認識由来は検出停止の5秒後に制限されるが、`WEBRTC` コマンドは任意のタイミングで開始・終了できる。
- **コマンド通話は自動終了しない**: `WEBRTC` 再入力・`STOP`・切断・置換・接続失敗まで継続する。
- **answer 待ちは15秒で timeout**: answerer が応答しない場合は `timeout` で両端末を終了する。接続後の断はクライアントの `failed` / `disconnected` 検知と、サーバの WS heartbeat で回収する。
- **WS 再接続で通話は終了**: SocketFacade の自動再接続では通話は復元しない。
- **SnowLeopard / noStream は answerer 候補外**: offerer 側は検出端末 / コマンド入力端末。`WEBRTC` コマンドは `stream: false` の端末では開始しない。`<index> WEBRTC` で指定した端末が SnowLeopard / noStream の場合も開始しない（ランダムで別の相手を選ばない）。
- **index の奪取防止**: `/1` などの index が使用中でも、別 `deviceId` の端末は既存端末の index を奪わず空き index を使う。同じ `deviceId` の再接続だけが旧接続を退避して index を引き継ぐ。
- **入力操作は登録済み端末のみ**: `charFromClient` は `connectFromClient` 済みの端末だけ受け付ける。`/nosound` はカメラ・マイクを初期化せず、ストリームも送らない制御専用クライアントとして登録する。
- **メディアのサーバ中継なし**: サーバはシグナリングのみ。TURN も werift も使わない。
- **コマンド由来は answerer の承諾が必要**: `WEBRTC` コマンドの通話は、answerer が確認UIで `ACCEPT` するまでメディアを送受信しない。15秒以内に承諾されない場合は `timeout` で終了する。`happy` / `surprised` の顔認識由来だけは自動応答する。
- **自動再生**: ブラウザの自動再生ポリシーで `#callVideo.play()` が拒否される場合がある。その場合は警告をログするだけで、通話状態は維持する（Safari / iOS は実機確認が必要）。
- **テスト範囲**: `callSession` の開始・候補除外・中継ルート・終了・切断・origin フィルタ・
  answer タイムアウト・置換時の既存通話維持
  （`test/webRTC/callSession.test.ts`）、`receiveFaceDetectResult` の happy / surprised 分岐と
  検出停止の5秒後の終了（`test/scenario/faceDetectScenario.test.ts`）、
  `WEBRTC` コマンドの開始・トグル・エラー（`test/cmd/execEnter.test.ts`）、
  番号指定の解決・自分指定・通話不可・置換（`test/cmd/execEnter.test.ts` / `test/webRTC/callSession.test.ts`）、
  `<index> WEBRTC` の振り分け（`test/cmd/splitSpace/splitSpace.test.ts`）、
  `receiveEnter` の振り分け（`test/cmd/receiveEnter.test.ts`）、
  `execStopCommand` の停止 + 通話終了（`test/cmd/execStopCommand.test.ts`）、
  `isSdpDescription` / `isIceCandidate` / `isSignalingId`
  （`test/socket/validateMessage.test.ts`）、
  WebRTC メッセージの検証・転送（`test/socket/webRtcMessage.test.ts`）、
  コマンド由来 answerer の承諾待ち・承諾後の answer（`test/webRTC/callClient.test.ts`）、
  WS heartbeat（`test/socket/heartbeat.test.ts`）、
  クライアントの置換競合・disconnected・自動再生失敗時の警告・通話終了時の映像クリア
  （`test/webRTC/callClient.test.ts`）。
  offer の重複・answer の先着拒否は `test/webRTC/callSession.test.ts` で検証する。
  WebRTC の実接続はブラウザ依存のため自動テストしない。

---

## 関連ファイル

### バックエンド

- `packages/backend/src/webRTC/callSession.ts` — 通話セッション・中継・終了・answer タイムアウト
- `packages/backend/src/scenario/faceDetectScenario.ts` — happy / surprised 時の通話開始 / 検出停止の5秒後の終了
- `packages/backend/src/cmd/receiveEnter.ts` — `WEBRTC` のコマンド判定
- `packages/backend/src/cmd/splitSpace/index.ts` — `<index> WEBRTC` の振り分け
- `packages/backend/src/cmd/execEnter.ts` — `WEBRTC` の開始 / トグル / 番号指定 / 応答
- `packages/backend/src/states.ts` — `helpList` の `WEBRTC` 説明
- `packages/backend/src/socket/wsServer.ts` — シグナリング受信・切断処理・heartbeat 起動
- `packages/backend/src/socket/webRtcMessage.ts` — クライアント → サーバの検証・ルーティング
- `packages/backend/src/socket/webRtcEvents.ts` — イベント名定数
- `packages/backend/src/socket/heartbeat.ts` — ping/pong 死活監視
- `packages/backend/src/socket/ioEmit.ts` — `webRtc*` 送信関数
- `packages/backend/src/socket/validateMessage.ts` — SDP / ICE / ID の検証
- `types/webRtcType.d.ts` — 共有シグナリング型

### フロントエンド

- `packages/frontend/src/webRTC/callClient.ts` — RTCPeerConnection・シグナリング・映像表示
- `packages/frontend/src/webRTC/events.ts` — イベント名定数
- `packages/frontend/src/socket.ts` — `initWebRtcCall()` の呼び出し
- `packages/frontend/html/index.html` / `snowleopard.html` — `#callVideo`
- `packages/frontend/public/client.css` — 最背面の全画面映像
