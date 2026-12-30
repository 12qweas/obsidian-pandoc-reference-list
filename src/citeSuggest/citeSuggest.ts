import Fuse from 'fuse.js';
import {
  App,
  Editor,
  EditorPosition,
  EditorSuggest,
  EditorSuggestContext,
  EditorSuggestTriggerInfo,
  Platform,
  TFile,
} from 'obsidian';
import { noteBibliography } from '../bib/bibManager';
import type { PartialCSLEntry } from '../bib/types';
import { getCachedEditorScan } from '../figures/figureExtension';
import { t } from '../lang/helpers';
import type ReferenceList from '../main';
import { inInlineCode } from '../parser/markdown';

const triggerRE = /(^|[ \t\v[\-\r\n;])(@)([\p{L}\p{N}:.#$%&\-+?<>~_/]+)$/u;

export class CiteSuggest extends EditorSuggest<Fuse.FuseResult<PartialCSLEntry>> {
  private plugin: ReferenceList;
  private request = 0;

  limit: number = 20;

  constructor(app: App, plugin: ReferenceList) {
    super(app);

    this.plugin = plugin;

    (this as any).suggestEl.addClass('pwc-suggest');
    (this as any).scope.register(['Mod'], 'Enter', (evt: KeyboardEvent) => {
      (this as any).suggestions.useSelectedItem(evt);
      return false;
    });

    this.setInstructions([
      {
        command: Platform.isMacOS ? '⌘ ↵' : 'ctrl ↵',
        purpose: t('Wrap cite key with brackets'),
      },
    ]);
  }

  close() {
    this.request++;
    this.plugin.bibManager.releaseSuggestions();
    super.close();
  }

  async getSuggestions(context: EditorSuggestContext) {
    const request = ++this.request;
    if (
      !context.query ||
      context.query.length < 2 ||
      context.query.includes(' ')
    ) {
      return null;
    }

    const { plugin } = this;
    if (!plugin.initPromise.settled) return null;

    try {
      const fuse = await plugin.bibManager.getSuggestionIndex(context.file);
      if (request !== this.request) return null;
      const results = fuse?.search(context.query, { limit: this.limit });
      return results?.length ? results : null;
    } catch (error) {
      if (request === this.request) console.error('Error loading citation suggestions', error);
      return null;
    }
  }

  renderSuggestion(
    sugg: Fuse.FuseResult<PartialCSLEntry>,
    el: HTMLElement
  ): void {
    const frag = createFragment();

    const item = sugg.item;

    if (!sugg.matches || !sugg.matches.length) {
      frag.createSpan({ text: `@${item.id}` });
      if (item.title)
        frag.createSpan({ text: item.title, cls: 'pwc-suggest-title' });
      return el.setText(frag);
    }

    const citekey = frag.createSpan({ text: '@' });
    const title = frag.createSpan('pwc-suggest-title');

    let prevTitleIndex = 0;
    let prevCiteIndex = 0;

    sugg.matches.forEach((m) => {
      m.indices.forEach((indices) => {
        const start = indices[0];
        const stop = indices[1] + 1;

        const target = m.key === 'title' ? title : citekey;
        const prev = m.key === 'title' ? prevTitleIndex : prevCiteIndex;

        target.appendText(m.value.substring(prev, start));
        target.append(
          createEl('strong', {
            text: m.value.substring(start, stop),
          })
        );

        if (m.key === 'title') {
          prevTitleIndex = stop;
        } else {
          prevCiteIndex = stop;
        }
      });
    });

    if (item.title) title.appendText(item.title.substring(prevTitleIndex));
    citekey.appendText(item.id.substring(prevCiteIndex));

    el.setText(frag);
  }

  private lastSelect?: { editor: Editor; line: number; ch: number };
  selectSuggestion(
    suggestion: Fuse.FuseResult<PartialCSLEntry>,
    event: KeyboardEvent | MouseEvent
  ): void {
    if (!this.context) return;
    const { editor, start, end, query } = this.context;
    if (editor.getRange(start, end) !== '@' + query) return this.close();
    const key = '@' + suggestion.item.id;
    const line = editor.getLine(start.line);
    const wrapped = line[start.ch - 1] === '[' && line[end.ch] === ']';
    const replaceStr = (event.metaKey || event.ctrlKey) && !wrapped ? '[' + key + ']' : key;
    this.lastSelect = {
      editor,
      ch: start.ch + replaceStr.length,
      line: start.line,
    };
    editor.replaceRange(replaceStr, start, end);
    this.close();
  }

  isRefreshing: boolean = false;
  async refreshZBib() {
    if (this.isRefreshing) return;
    this.isRefreshing = true;
    try {
      await this.plugin.bibManager.refreshGlobalZBib();
    } catch (error) {
      console.error('Error refreshing Zotero suggestions', error);
    } finally {
      this.isRefreshing = false;
    }
  }

  onTrigger(cursor: EditorPosition, editor: Editor, file: TFile): EditorSuggestTriggerInfo {
    const { enableCiteKeyCompletion, pullFromZotero } = this.plugin.settings;
    if (!enableCiteKeyCompletion) return null;

    const { lastSelect } = this;
    this.lastSelect = undefined;
    if (
      lastSelect?.editor === editor &&
      cursor.ch === lastSelect.ch &&
      cursor.line === lastSelect.line
    ) {
      return null;
    }

    const line = editor.getLine(cursor.line) || '';
    const match = line.slice(0, cursor.ch).match(triggerRE);

    if (!match || /^(?:fig|tbl)(?::|$)/.test(match[3])) return null;
    const triggerIndex = match.index + match[1].length;
    if (getCachedEditorScan(editor)?.excludedLines.has(cursor.line) ||
        inInlineCode(line, triggerIndex)) return null;
    if (!this.context && pullFromZotero && !noteBibliography(file)) {
      this.refreshZBib();
    }

    const startPos = {
      line: cursor.line,
      ch: triggerIndex,
    };

    return {
      start: startPos,
      end: cursor,
      query: match[3],
    };
  }
}
