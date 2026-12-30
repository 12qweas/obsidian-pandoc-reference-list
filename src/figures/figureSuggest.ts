import {
  Editor,
  EditorPosition,
  EditorSuggest,
  EditorSuggestContext,
  EditorSuggestTriggerInfo,
} from 'obsidian';

import type ReferenceList from '../main';
import { getEditorScan } from './figureExtension';
import { PandocDef, figureKey, formatLabel, inInlineCode } from './scanner';

/** 输入 @ / @fig / @fig:id 时触发的图表自动补全。 */
export class FigureTableSuggest extends EditorSuggest<PandocDef> {
  plugin: ReferenceList;

  constructor(plugin: ReferenceList) {
    super(plugin.app);
    this.plugin = plugin;
  }

  onTrigger(
    cursor: EditorPosition,
    editor: Editor
  ): EditorSuggestTriggerInfo | null {
    const line = editor.getLine(cursor.line);
    const match = line.slice(0, cursor.ch).match(/@(?:(?:fig|tbl)(?::[\p{L}\p{N}_-]*)?)?$/u);
    if (!match || /[\w@\\]/.test(line.charAt(match.index - 1)) ||
        inInlineCode(line, match.index)) return null;
    return {
      start: { line: cursor.line, ch: match.index },
      end: cursor,
      query: match[0],
    };
  }

  getSuggestions(context: EditorSuggestContext): PandocDef[] {
    const { defs, excludedLines } = getEditorScan(context.editor);
    if (excludedLines.has(context.start.line)) return [];
    const [type, query = ''] = context.query.slice(1).toLowerCase().split(':');
    return Array.from(defs.values()).filter((d) =>
      (!type || type === d.type) &&
      (d.id.toLowerCase().includes(query) || d.caption.toLowerCase().includes(query))
    );
  }

  renderSuggestion(def: PandocDef, el: HTMLElement): void {
    el.createEl('span', {
      text: `${formatLabel(def, this.plugin.settings)} ${def.caption || ''} `,
      cls: 'pandoc-suggest-label',
    });
    el.createEl('small', { text: `(${def.id})`, cls: 'pandoc-suggest-id' });
  }

  selectSuggestion(def: PandocDef): void {
    if (!this.context) return;
    const { editor, start, end, query } = this.context;
    const line = editor.getLine(start.line);
    if (line?.slice(start.ch, end.ch) !== query) return;
    let insert = '@' + figureKey(def);
    const rest = line.slice(end.ch).match(/^[\w-]*/)[0];
    const replaceRest = insert === line.slice(start.ch, end.ch) + rest;
    const to = { line: end.line, ch: end.ch + (replaceRest ? rest.length : 0) };
    if (this.plugin.settings.enableAutoBrackets) {
      const open = line.slice(0, start.ch).match(/([(（])\s*$/)?.[1];
      const close = line.slice(to.ch).match(/^(?:\s+[a-zA-Z])?\s*([)）])/)?.[1];
      if (!open) insert = (close === '）' ? '（' : '(') + insert;
      if (!close) insert += open === '（' ? '）' : ')';
    }
    editor.replaceRange(insert, start, to);
  }
}
