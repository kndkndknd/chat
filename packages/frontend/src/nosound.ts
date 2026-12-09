// /nosound は BASS を鳴らさず、カメラ・マイクも初期化しない制御専用の
// 端末として扱う。パス判定は README の「パスに含まれる文字列」に合わせ、
// 他の nosound 判定（BASS 抑制・canvasSizing）と同じ部分一致にする。
export const isNoSoundPath = (pathname: string): boolean =>
  pathname.includes("nosound");
