const FENCE = /^ {0,3}(\x60{3,}|~{3,})(.*)$/;
const FRONTMATTER = /^(?:---|\.\.\.)[ \t]*$/m;

export interface ScanLine {
  text: string;
  from: number;
}

export interface LineSource {
  readonly lineCount: number;
  line(index1: number): ScanLine; // 1-based
}

function hasClosingDelimiter(source: string | LineSource, firstLine: string) {
  if (typeof source === 'string') return FRONTMATTER.test(source.slice(firstLine.length));
  for (let i = 2; i <= source.lineCount; i++) {
    if (FRONTMATTER.test(source.line(i).text)) return true;
  }
  return false;
}

/** Call in document order, including lines that contain no markers. */
export function markdownBlockFilter(source: string | LineSource) {
  let yaml = false;
  let fence = '';
  return (text: string, line: number): boolean => {
    // A leading horizontal rule without a closing delimiter is ordinary Markdown.
    if (line === 0 && /^\uFEFF?---[ \t]*$/.test(text)) {
      yaml = hasClosingDelimiter(source, text);
    }
    if (yaml) {
      if (line > 0 && FRONTMATTER.test(text)) yaml = false;
      return true;
    }
    const marker = FENCE.exec(text);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
      return true;
    }
    if (marker && (marker[1][0] === '~' || !marker[2].includes('\x60'))) {
      fence = marker[1];
      return true;
    }
    return false;
  };
}

export function isBlockBoundary(text: string) {
  return FENCE.test(text) || FRONTMATTER.test(text) || text.startsWith('\uFEFF---');
}

export function escaped(text: string, index: number): boolean {
  let start = index;
  while (start > 0 && text[start - 1] === '\\') start--;
  return (index - start) % 2 !== 0;
}

/** 匹配成对、等长的反引号。未闭合的反引号仍视为普通文本。 */
export function inlineCode(text: string): Array<[number, number]> {
  if (!text.includes('\x60')) return [];
  const runs = Array.from(text.matchAll(/\x60+/g));
  const ranges: Array<[number, number]> = [];
  for (let i = 0; i < runs.length; i++) {
    const start = runs[i];
    if (escaped(text, start.index)) continue;
    for (let j = i + 1; j < runs.length; j++) {
      if (runs[j][0].length !== start[0].length) continue;
      ranges.push([start.index, runs[j].index + runs[j][0].length]);
      i = j;
      break;
    }
  }
  return ranges;
}

export function inInlineCode(text: string, index: number): boolean {
  return inlineCode(text).some(([from, to]) => from <= index && index < to);
}
