import * as readline from "readline";
import { charProcess } from "./charProcess";

// ブラウザからの入力には WebSocket 接続ごとの client id があるが、
// サーバターミナルからの入力には対応するクライアントが無いため固定の source id を使う。
export const TERMINAL_SOURCE_ID = "terminal";

// ブラウザ側 textInput.ts は入力を大文字化して送る。ターミナル入力でも
// 小文字（全角英字を含む）を大文字化してから charProcess へ渡す。
export const normalizeTerminalChar = (character: string): string =>
  character.toUpperCase();

// ブラウザからの文字列入力と同じく、1 文字ずつ charProcess へ通してから
// Enter を渡す。入力途中の文字列は stringEmit で接続クライアントにも配信される。
export const processTerminalLine = (
  line: string,
  sourceId: string = TERMINAL_SOURCE_ID,
): void => {
  let strings = "";
  for (const character of line) {
    strings = charProcess(normalizeTerminalChar(character), strings, sourceId);
  }
  charProcess("Enter", strings, sourceId);
};

export const startTerminalInput = (
  input: NodeJS.ReadableStream = process.stdin,
): readline.Interface => {
  // output を渡さず terminal モードにしないことで、TTY では端末ドライバの
  // 行編集・エコーをそのまま使える。パイプ入力（テストや自動化）でも動く。
  const rl = readline.createInterface({
    input,
    crlfDelay: Infinity,
  });

  rl.on("line", (line) => {
    try {
      processTerminalLine(line);
    } catch (error) {
      console.error("[terminal] input failed:", error);
    }
  });

  return rl;
};
