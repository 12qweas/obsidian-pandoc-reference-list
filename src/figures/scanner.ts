import type { ReferenceListSettings } from '../settings';
import type { LineSource, ScanLine } from '../parser/markdown';
import { escaped, inlineCode, isBlockBoundary, markdownBlockFilter } from '../parser/markdown';
export type { LineSource, ScanLine } from '../parser/markdown';
export { inInlineCode } from '../parser/markdown';

export type PandocType = 'fig' | 'tbl';
type Prefixes = Pick<ReferenceListSettings, 'figurePrefix' | 'tablePrefix'>;
type LabelOptions = Prefixes &
  Pick<ReferenceListSettings, 'enableIntegrityCheck' | 'enableClickToJump'>;

interface Identifier {
  type: PandocType;
  id: string;
}

export interface PandocDef extends Identifier {
  number: string;
  suffix: string;
  caption: string;
  line: number; // 0-based
  usageCount: number;
  duplicate: boolean;
}

export interface FigurePlacement extends Identifier {
  kind: 'def' | 'ref';
  from: number;
  to: number;
  line: number;
  locator: string;
  definition?: PandocDef;
}

// 只保留含标记的行，token 使用行内偏移，普通正文调整长度时可复用。
interface Token extends Identifier {
  kind: 'def' | 'ref' | 'bare';
  start: number;
  end: number;
  suffix: string;
  caption: string;
}

interface Row {
  line: number;
  from: number;
  tokens: Token[];
}

export interface EditorScan {
  /** 每个类型和 ID 的首个定义是补全和跳转目标。 */
  defs: Map<string, PandocDef>;
  definitions: PandocDef[];
  refIds: Set<string>;
  placements: FigurePlacement[];
  rows: Row[];
  excludedLines: Set<number>;
}

export function figureKey({ type, id }: Identifier): string {
  return type + ':' + id;
}

export function prefixFor(type: PandocType, settings: Prefixes): string {
  return type === 'fig' ? settings.figurePrefix || '图' : settings.tablePrefix || '表';
}

export function formatLabel(def: PandocDef, settings: Prefixes): string {
  return prefixFor(def.type, settings) + def.number + def.suffix;
}

export type LabelIssue = 'missing' | 'duplicate' | 'unused' | null;

export function definitionIssue(def: PandocDef): LabelIssue {
  if (def.duplicate) return 'duplicate';
  return def.usageCount === 0 ? 'unused' : null;
}

export function formatPlacement(p: FigurePlacement, scan: EditorScan, options: LabelOptions) {
  const def = p.definition || scan.defs.get(figureKey(p));
  const label = def ? formatLabel(def, options) : prefixFor(p.type, options) + '?';
  let issue: LabelIssue = null;
  if (options.enableIntegrityCheck) {
    if (!def) issue = 'missing';
    else if (p.kind === 'def') issue = definitionIssue(def);
    else if (def.duplicate) issue = 'duplicate';
  }
  const text = p.kind === 'def'
    ? label + (def.caption ? ' ' + def.caption : '')
    : '(' + label + p.locator + ')';
  const targetLine = options.enableClickToJump && p.kind === 'ref' && def ? def.line : null;
  return { text, issue, targetLine };
}

export function nextFigureId(scan: EditorScan, now = new Date()): string {
  const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes()]
    .map((n) => String(n).padStart(2, '0')).join('');
  let id = stamp;
  for (let i = 2; scan.defs.has('fig:' + id); i++) id = stamp + '-' + i;
  return id;
}

/** 按行顺序读取，偏移和 CodeMirror 一样按 UTF-16 和单个换行符计。 */
export function editorLineSource(editor: {
  lineCount(): number;
  getLine(n: number): string;
}): LineSource {
  let next = 0;
  let offset = 0;
  return {
    lineCount: editor.lineCount(),
    line(i) {
      if (i <= next) {
        next = 0;
        offset = 0;
      }
      while (next < i - 1) offset += editor.getLine(next++).length + 1;
      const text = editor.getLine(next++);
      const from = offset;
      offset += text.length + 1;
      return { text, from };
    },
  };
}

const MARKER = /\{#(fig|tbl):([\w-]+)(?:[ \t]+[^{}]*)?\}([a-zA-Z])?|[(（]\s*@(fig|tbl):([\w-]+)([^@()（）{}\x60]*)[)）]|@(fig|tbl):([\w-]+)/g;

function parseLine(text: string): Token[] {
  const tokens: Token[] = [];
  if (!text.includes('fig:') && !text.includes('tbl:')) return tokens;
  const code = inlineCode(text);
  let previous = 0;
  let match: RegExpExecArray;
  MARKER.lastIndex = 0;
  while ((match = MARKER.exec(text))) {
    let start = match.index;
    const end = MARKER.lastIndex;
    if (escaped(text, start) || code.some(([a, b]) => start >= a && start < b)) continue;
    const type = (match[1] || match[4] || match[7]) as PandocType;
    const id = match[2] || match[5] || match[8];
    const kind = match[1] ? 'def' : match[4] ? 'ref' : 'bare';
    let suffix = match[3] || match[6] || '';
    let caption = '';
    if (kind === 'def') {
      const before = text.slice(previous, start);
      if (type === 'fig') {
        const alt = /!\[([^\]]*)\]/.exec(before.slice(before.lastIndexOf('![')));
        caption = alt?.[1] || '';
      } else {
        // 不覆盖同一行更早的标签、文献引用或行内代码。
        const title = /(?:^|\s)(:\s*[^]*?)\s*$/.exec(before);
        const part = title ? title[1] : before.trimStart();
        if (!/[@\x60]/.test(part)) {
          start = previous + before.indexOf(part);
          caption = part.replace(/^:\s*/, '').trim();
        }
      }
    } else if (/^\s*[a-zA-Z]\s*$/.test(suffix)) {
      suffix = suffix.trim();
    }
    tokens.push({ kind, type, id, start, end, suffix, caption });
    previous = end;
  }
  return tokens;
}

function indexRows(rows: Row[], excludedLines: Set<number>): EditorScan {
  const defs = new Map<string, PandocDef>();
  const definitions: PandocDef[] = [];
  const placements: FigurePlacement[] = [];
  const counts = new Map<string, number>();
  const numbers = { fig: 0, tbl: 0 };

  for (const { line, from, tokens } of rows) {
    for (const token of tokens) {
      const { type, id, kind, start, end, caption, suffix } = token;
      const key = figureKey(token);
      let definition: PandocDef;
      if (kind === 'def') {
        const first = defs.get(key);
        definition = {
          type, id, caption, suffix, line, number: String(++numbers[type]),
          usageCount: 0, duplicate: !!first,
        };
        if (first) first.duplicate = true;
        else defs.set(key, definition);
        definitions.push(definition);
      } else {
        counts.set(key, (counts.get(key) || 0) + 1);
        if (kind === 'bare') continue;
      }
      placements.push({
        kind, type, id, line, from: from + start, to: from + end,
        locator: kind === 'ref' ? suffix : '', definition,
      });
    }
  }
  for (const def of definitions) def.usageCount = counts.get(figureKey(def)) || 0;
  return { rows, excludedLines, defs, definitions, refIds: new Set(counts.keys()), placements };
}

export function scanEditor(src: LineSource): EditorScan {
  const rows: Row[] = [];
  const excludedLines = new Set<number>();
  const excluded = markdownBlockFilter(src);
  for (let line = 0; line < src.lineCount; line++) {
    const { text, from } = src.line(line + 1);
    if (excluded(text, line)) {
      excludedLines.add(line);
      continue;
    }
    const tokens = parseLine(text);
    if (tokens.length) rows.push({ line, from, tokens });
  }
  return indexRows(rows, excludedLines);
}

/** 单行改动仅重解析这一行。可能改变后续 Markdown 上下文时交给调用方全扫。 */
export function updateScanLine(
  scan: EditorScan, line: number, oldText: string, current: ScanLine
): EditorScan | null {
  const { text, from } = current;
  if (isBlockBoundary(oldText) || isBlockBoundary(text)) {
    return null;
  }
  const delta = text.length - oldText.length;
  const tokens = scan.excludedLines.has(line) ? [] : parseLine(text);
  const index = scan.rows.findIndex((row) => row.line >= line);
  const replace = index !== -1 && scan.rows[index].line === line;
  const changed = replace || tokens.length > 0;
  if (!changed && (!delta || index === -1)) return scan;

  const rows = scan.rows.map((row) =>
    delta && row.line > line ? { ...row, from: row.from + delta } : row
  );
  if (changed) {
    rows.splice(index < 0 ? rows.length : index, replace ? 1 : 0, ...(
      tokens.length ? [{ line, from, tokens }] : []
    ));
    return indexRows(rows, scan.excludedLines);
  }
  const placements = scan.placements.map((p) =>
    p.line > line ? { ...p, from: p.from + delta, to: p.to + delta } : p
  );
  return { ...scan, rows, placements };
}
