# PLAYBACK の端末別絞り込み

## コマンド

| 形式 | 動作 |
| --- | --- |
| `PLAYBACK` | 保存済みの全 PLAYBACK バッファを再生する（従来どおり）。 |
| `PLAYBACK <client index>` | `<client index>` の端末が録音したバッファだけを再生する。 |
| `STOP PLAYBACK` / `STOP` | 再生を停止し、絞り込み条件も解除する。 |
| `CLEAR BUFFER` / `CLEAR PLAYBACK` | バッファと絞り込み条件を削除する。 |

- 番号は `<index> <cmd>`（例: `1 VOICE`）で使う client index と同じ。
- 再生先（出力端末）は従来どおりランダムな stream client。録音元の端末とは限らない。
- `RANDOM` が ON のときは、同じ端末のバッファ内だけでランダムに選ぶ。
- 別の `PLAYBACK <m>` を実行すると、前の再生を置き換える。

## 録音側

`workletBufferFromClient` は PLAYBACK チャンクを `streamsRedis.push("PLAYBACK", ...)` するとき、
接続 ID (`id`) から `clientState.client[id].index` を引き、`recorderIndex` として保存する。

- 接続 ID は再接続で変わるため、バッファには index を保存する。
- `/1` `/2` `/3` の URL パスで接続した端末は index が固定される。
- それ以外の端末は接続時に未使用の最小 index が割り当てられるため、再接続で番号が変わり得る。
- `GET /api/clear-buffer` や `CLEAR BUFFER` で消したバッファは復元できない。

既存の PLAYBACK バッファには `recorderIndex` が無い。これらは引数なしの `PLAYBACK` でのみ
再生でき、`PLAYBACK <n>` の対象にはならない。デプロイ後に新しく録音したバッファから
端末別の絞り込みが有効になる。

## 再生側の流れ

1. `PLAYBACK <n>` は `splitPlaybackWithIndex(n)` で `recorderIndex = n` のバッファ位置を確認する。
2. 対象が無ければ `NO BUFFER: PLAYBACK <n>` を表示して終了する（全バッファへは落とさない）。
3. `execStreamPreparation` が `playbackFilter` に `{ kind: "recorderIndex", index: n }` を記録し、
   ランダムな出力端末を `streamState.target.PLAYBACK` に設定する。
4. `execStream` が `getPositionsByRecorderIndex` で位置一覧を取得し、カーソル順（RANDOM 時は
   ランダム）で 1 チャンクずつ送る。末尾まで送ったら先頭へ戻る。
5. フロントエンドは次チャンクを `streamReqFromClient` で要求する。要求には絞り込み条件が
   含まれないため、`resolvePlaybackRequest` が `playbackFilter` を引き継ぐ。
6. `streamReqFromClient` は `streamState.target.PLAYBACK` に含まれない端末からの遅延要求を
   無視する。古い再生の端末が新しい再生へ混ざらない。

## 実装ファイル

| ファイル | 役割 |
| --- | --- |
| `src/stream/playbackFilter.ts` | 現在の PLAYBACK 絞り込み条件（recorderIndex / recordIndex）を保持。 |
| `src/stream/resolvePlaybackRequest.ts` | 継続要求に適用する条件を決め、古い端末の要求を弾く。 |
| `src/stream/execStream.ts` | recorderIndex の位置一覧・カーソル・RANDOM を処理。 |
| `src/cmd/execStreamPreparation.ts` | 再生開始時に `playbackFilter` を更新。 |
| `src/cmd/splitSpace/splitPlaybackWithIndex.ts` | `PLAYBACK <n>` の検証・開始・メッセージ。 |
| `src/redis/streamsRedis.ts` | `recorderIndex` の保存、軽量メタデータ、位置一覧、カーソル。 |
| `src/stream/audioWorklet/workletBufferFromClient.ts` | 録音チャンクへ `recorderIndex` を付与。 |

## Redis

- `streams:PLAYBACK:buff`: 従来のバッファ本体。`recorderIndex` を含む。
- `streams:PLAYBACK:meta`: 本体と同順の `{ r, c, t }`（recordIndex / recorderIndex / timestamp）。
  本体を全件パースせずに端末別の位置を引くための軽量キャッシュ。
- `streams:PLAYBACK:recorderCursor:<n>`: 端末 n の送出カーソル。

`meta` の件数が本体と食い違う場合は `ensureMeta` が本体から再構築する。手動スクリプトで
本体を書き換えた場合は `meta` を削除すれば次回 lookup で作り直される。

## faceDetect との関係

faceDetect は従来どおり `recordIndex`（録音セッション）で絞り込む。`playbackFilter` は
`kind: "recordIndex"` も保持できるため、フロントエンドが index を送り返さなくても
同一セッションの再生が継続する。`PLAYBACK <n>` と faceDetect が同時に走る場合は、
後から開始した方が条件を置き換える。

## 既知の制約

- 既存の PLAYBACK バッファ（`recorderIndex` 無し）は端末別に再生できない。
- 切り替え時、旧出力端末には最後の映像フレームが残る。音声は新しいチャンクが
  届かなくなることで止まるが、明示的な消去は行わない。
- QUANTIZE が ON の旧出力端末は、最後のチャンクを小節ごとにローカル再生し続ける。
  サーバは旧端末からの要求を無視するため新しい再生には混ざらないが、旧端末の
  ローカル再生を止めるには `STOP` が必要。
- 同時に複数の `PLAYBACK <n>` を鳴らすことはできない（後から実行した方が置き換える）。
- `/1` `/2` `/3` 以外の端末は再接続で index が変わり得る。録音済みバッファは
  録音時点の index を保持するため、再接続後の新しい index とは一致しない場合がある。

## テスト

- `test/stream/execStreamPlayback.test.ts`: 端末別・セッション別の選出、フォールバック禁止、RANDOM。
- `test/stream/resolvePlaybackRequest.test.ts`: 継続要求の条件解決と target 外の拒否。
- `test/cmd/splitPlaybackWithIndex.test.ts`: コマンド検証と開始。
- `test/redis/streamsRedis/meta.test.ts`: meta の追記・lookup・再構築。
- `test/stream/audioWorklet/workletBufferFromClient.test.ts`: `recorderIndex` の付与。
