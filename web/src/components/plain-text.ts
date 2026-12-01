// Markdown as the plain text a preview shows, apart from any rendering: the words an answer says,
// its Markdown's marks dropped, a table's cells as words rather than pipes. It touches no DOM, so
// its logic runs anywhere.
// See ../../../docs/client.md

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const SETEXT = /^\s{0,3}(=+|-+)\s*$/;
const BLOCK_MARKS = /^\s*(?:>\s?)*\s*(?:#{1,6}\s+|(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?)?/;
const CLOSING_HASHES = /\s+#+\s*$/;
const PIPE = /(?<!\\)\|/;

function cells(line: string): string[] {
  const trimmed = line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

function inline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, "$1")
    .replace(/(`+)(.+?)\1/g, "$2")
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "$1")
    .replace(/\*(?=\S)(.+?)(?<=\S)\*/g, "$1")
    .replace(/(?<![\p{L}\p{N}])_(?=\S)(.+?)(?<=\S)_(?![\p{L}\p{N}])/gu, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, "$1");
}

/**
 * The text Markdown `source` says, on one line: a fence's and a rule's lines dropped, a code
 * block's lines kept as written, a heading's, a quote's, and a list item's marks dropped, a table's
 * delimiter row dropped and each row's cells as words, and inline, a link's or an image's text kept
 * without its URL, and code spans, emphasis, strong, strikethrough, and escapes without their
 * marks; whitespace runs collapse to one space. Raw HTML stays as its own text, as the renderer
 * shows it.
 */
export function plainText(source: string): string {
  const lines = source.split(/\r?\n/);
  const words: string[] = [];
  let fence: string | undefined;
  let table = false;
  lines.forEach((line, index) => {
    const fenced = FENCE.exec(line);
    if (fence !== undefined) {
      if (fenced && fenced[1][0] === fence[0] && fenced[1].length >= fence.length)
        fence = undefined;
      else words.push(line);
      return;
    }
    if (fenced) {
      fence = fenced[1];
      return;
    }
    const piped = PIPE.test(line);
    const next = lines[index + 1] ?? "";
    table = piped && (table || (TABLE_DELIMITER.test(next) && PIPE.test(next)));
    if (table && TABLE_DELIMITER.test(line)) return;
    if (table) {
      words.push(...cells(line).map(inline));
      return;
    }
    if (RULE.test(line) || SETEXT.test(line)) return;
    words.push(inline(line.replace(BLOCK_MARKS, "").replace(CLOSING_HASHES, "")));
  });
  return words.join(" ").replace(/\s+/g, " ").trim();
}
