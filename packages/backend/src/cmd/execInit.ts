import { initRedis } from "../redis/initRedis";
import { resetAllStates } from "../redis/stateRedis";
import { streamsRedis } from "../redis/streamsRedis";
import { restoreStreamListFromKeys } from "../stream/restoreStreamState";
import { stringEmit, muteReqEmit, erasePrintEmit } from "../socket/ioEmit";
import { stopAllTorches } from "./execTorch";
import { ioState } from "../state/states/ioState";
import { cmdState } from "../state/states/cmdState";
import { flagState } from "../state/states/flagState";
import { broadcastChatRoles } from "../stream/chatRole";

// 起動時の initStreams と同じ扱い。CHAT / INTERNET はコマンド対象の
// streamList には加えない。
const STORAGE_ONLY_STREAMS = new Set(["CHAT", "INTERNET"]);

/**
 * INIT コマンド（引数なし）。
 *
 * 1. 全ストリームバッファを削除する（chats / VIDEOBUFFER も含む）
 * 2. Redis の state:* に永続化している変数を初期値へ戻す
 * 3. 完了後に画面へ "INIT DONE" を表示する
 *
 * 動的に追加されたストリームは streamList に残すが、state 側のキーは
 * 起動時 (initStreams) と同じく既定値で作り直す。
 */
export const execInit = async (): Promise<boolean> => {
  try {
    await initRedis();
    await resetAllStates();

    const savedStreams = await streamsRedis.getAllKeys();
    restoreStreamListFromKeys(
      savedStreams.filter((stream) => !STORAGE_ONLY_STREAMS.has(stream)),
    );

    // 初期値へ戻したゲイン / ミュートを接続中の端末へ同期する。
    ioState.io?.emit("gainFromServer", cmdState.GAIN);
    muteReqEmit(flagState.mute);
    ioState.io?.emit("voiceGenderFromServer", {
      gender: cmdState.voiceGender,
    });
    ioState.io?.emit("voskTimbreFromServer", {
      enabled: flagState.voskTimbre,
    });
    broadcastChatRoles();

    // 初期化で bpmState が作り直されるため、接続中端末のライトを消す。
    stopAllTorches();

    // 録画終了時に消し損ねた VIDEORECORD 表示などが残っていれば消す。
    erasePrintEmit();

    stringEmit("INIT DONE", true);
    return true;
  } catch (error) {
    console.error("INIT failed:", error);
    stringEmit("INIT FAILED", true);
    return false;
  }
};
