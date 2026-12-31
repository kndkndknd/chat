export const chat_web = true;

export const helpList = {
  FEEDBACK:
    "マイクで拾った音をそのPCから再生するので、ほとんどの場合フィードバックが起こる",
  WHITENOISE: "ホワイトノイズを再生する",
  CLICK: "クリックを再生する",
  BASS: "ベースを発音する。BASSコマンドではランダムなPCからの発音で\\キーを押すと押したPCからの発音になる。音程はAのキーのランダム",
  SIMULATE: "マイクで拾った音の音程を真似してサイン波を出す",
  METRONOME: "BPMに合わせて定期的にクリックが鳴る",
  PORTAMENT:
    "サイン波の周波数の変化をなだらかにする。数字を指定するとその秒数で変化する",
  SAMPLERATE:
    "SAMPLERATEまたはRATEのあとに数字でサンプリングレートを指定する、CHATやPLAYBACK、VIDEOCHAT、VIDEOPLAYBACKの再生速度・ピッチが変わる",
  BPM: "後ろに数字をつけてBPMを指定する。METRONOMEや、CHAT等をGRIDで再生するときにそのBPMで再生される",
  GLITCH: "カメラで拾った画像をグリッチさせる。音声はリバーブ音のみになる",
  GRID: "CHAT、PLAYBACK等をBPMのグリッドに沿って再生する（マシンパワー等によってはずれる）",
  VOICE: "キーボード入力内容を喋るモードを切り替える",
  MUTE: "全端末の音声出力をミュートする。MUTE OFF または UNMUTE で解除",
  UNMUTE: "全端末の音声出力のミュートを解除する",
  NOISECANCEL:
    "FEEDBACK 発音中と CHAT 送信中のフィードバック除去（NLMS）をトグルする。PLAYBACK/TIMELAPSE は対象外。番号指定で個別、引数なしで全端末",
  WHISPER:
    "Whisper STT をトグルする。WHISPER ON/OFF で明示指定、番号指定で個別、引数なしで全端末",
  RANDOM: "PLAYBACKやUPLOADコマンドで取得した音声・映像の順序をランダムにする",
  HELP: "このコマンド",
  INIT:
    "全ストリームバッファを消去し、Redis に永続化している state を初期値に戻す。完了後に INIT DONE を表示する",
  PREVIOUS: "STOPする直前に再生されていた内容をまとめて再生する。PREVでも可",
  INSERT:
    "自宅のサーバのDBにPLAYBACK等を保存する INSERT (STREAM名) (場所) (日付)の形式で実行する",
  FACEMASK:
    "指定ストリームの全画像を白抜きして置き換える。FACEMASK PLAYBACK / FACEMASK TIMELAPSE / FACEMASK <UPLOAD名> で実行する",
  VIDEOCHAT:
    "全stream端末で短い録画を中継し合うループをトグルする。実行中の再入力、STOP、STOP VIDEOCHAT で停止する (STOP VIDEOCHAT は他ストリーム・コマンドを止めない)。VIDEOCHAT TRUE / FALSE で入力端末を、<index> VIDEOCHAT TRUE / FALSE で番号指定端末を中継対象に追加 / 除外する。VIDEOCHAT IN 0,1,3 / VIDEOCHAT OUT 0,2,4 で録画側 / 再生側の端末 index を制限し、VIDEOCHAT IN ALL / VIDEOCHAT OUT ALL / VIDEOCHAT ALL で解除する。VIDEOCHAT <min>-<max> (秒、例: VIDEOCHAT 0.5-2.5) でランダムな録画長の範囲を変更する (下限 0.3 秒、上限 10 秒、既定 0.3-1.0 秒)",
  CHAT:
    "CHAT の入出力端末を制限する。CHAT IN 0,1,3 / CHAT OUT 0,2,4（カンマ区切りの端末 index、設定変更のみ）。CHAT IN ALL / CHAT OUT ALL で各解除、CHAT ALL で両方解除",
  VIDEORECORD:
    "登録クライアント全員が 0.1〜1.5 秒の短い録画を 1 端末 10 本ずつ送信し、Redis に蓄積する。送信中は全端末に VIDEORECORD を表示する。実行中の再入力は無視し、STOP VIDEORECORD / STOP で中断する。蓄積キューは残す。",
  VIDEOPLAYBACK:
    "蓄積した動画チャンクをランダムな端末で再生し、再生終了後に次のチャンクへ進む。正常終了したチャンクはキュー末尾へ戻して繰り返す。実行中の再入力は無視し、STOP VIDEOPLAYBACK / STOP で停止する（キューは残す）。再生速度は SAMPLERATE の VIDEOCHAT 値に従う。",
};
