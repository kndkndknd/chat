export const MAX_VISUAL_LINE_WIDTH = 64;
const MAX_FONT_SIZE = 32;
const LINE_HEIGHT_FACTOR = 1.25;
const HEIGHT_USAGE = 0.85;

export type TextAlign = "left" | "center";

export const getTextAnchor = (
  canvasWidth: number,
  align?: TextAlign,
): { x: number; textAlign: TextAlign } =>
  align === "left"
    ? { x: canvasWidth / 20, textAlign: "left" }
    : { x: canvasWidth / 2, textAlign: "center" };

export const visualLength = (text: string): number => {
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    const chr = text.charCodeAt(i);
    if (
      (chr >= 0x00 && chr < 0x81) ||
      chr === 0xf8f0 ||
      (chr >= 0xff61 && chr < 0xffa0) ||
      (chr >= 0xf8f1 && chr < 0xf8f4)
    ) {
      length += 1;
    } else {
      length += 2;
    }
  }
  return length;
};

const takeByVisualLength = (text: string, maxLength: number): string => {
  let length = 0;
  let end = 0;
  for (const char of text) {
    const charLength = visualLength(char);
    if (length + charLength > maxLength && end > 0) break;
    length += charLength;
    end += char.length;
  }
  return text.slice(0, end);
};

const wrapLine = (line: string, maxWidth: number): string[] => {
  const trimmed = line.trim();
  if (trimmed === "") return [""];

  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  const pushCurrent = () => {
    if (current !== "") {
      lines.push(current);
      current = "";
    }
  };

  for (const word of words) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (visualLength(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }

    pushCurrent();
    if (visualLength(word) <= maxWidth) {
      current = word;
      continue;
    }

    let rest = word;
    while (visualLength(rest) > maxWidth) {
      const piece = takeByVisualLength(rest, maxWidth);
      lines.push(piece);
      rest = rest.slice(piece.length);
    }
    current = rest;
  }
  pushCurrent();

  return lines.length > 0 ? lines : [""];
};

export const layoutMultilineText = (
  text: string,
  canvasWidth: number,
  canvasHeight: number,
): { lines: string[]; fontSize: number; lineHeight: number } => {
  const wrapped = text
    .split(/\r?\n/)
    .flatMap((line) => wrapLine(line, MAX_VISUAL_LINE_WIDTH));

  const maxLineWidth = Math.max(1, ...wrapped.map(visualLength));
  const widthFontSize = (canvasWidth * 4) / 3 / maxLineWidth;
  const heightFontSize =
    (canvasHeight * HEIGHT_USAGE) /
    Math.max(1, wrapped.length * LINE_HEIGHT_FACTOR);
  const fontSize = Math.max(
    1,
    Math.floor(Math.min(MAX_FONT_SIZE, widthFontSize, heightFontSize)),
  );

  return {
    lines: wrapped,
    fontSize,
    lineHeight: fontSize * LINE_HEIGHT_FACTOR,
  };
};
