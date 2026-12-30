import { ItemView, MarkdownView, TFile, WorkspaceLeaf, debounce } from 'obsidian';

import { t } from '../lang/helpers';
import type ReferenceList from '../main';
import { getEditorScan } from './figureExtension';
import { issueMessage } from './figureLabel';
import { PandocDef, definitionIssue, figureKey, formatLabel } from './scanner';

export const VIEW_TYPE_FIGURE_NAV = 'pandoc-figure-navigator';

export class FigureNavigatorView extends ItemView {
  private source: MarkdownView | null = null;
  private file: TFile | null = null;
  private definitions: PandocDef[] | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: ReferenceList) {
    super(leaf);
  }

  getViewType() {
    return VIEW_TYPE_FIGURE_NAV;
  }
  getDisplayText() {
    return t('Figures & tables');
  }
  getIcon() {
    return 'image';
  }

  async onOpen() {
    const workspace = this.app.workspace;
    this.updateView();
    this.registerEvent(workspace.on('active-leaf-change', () => this.updateView()));
    this.registerEvent(workspace.on('file-open', () => this.updateView()));
    this.registerEvent(workspace.on('layout-change', () => this.updateView()));
    const update = debounce(() => this.updateView(), 300, true);
    this.registerEvent(workspace.on('editor-change', update));
    this.register(() => update.cancel());
  }

  private getMarkdownView(): MarkdownView | null {
    const workspace = this.app.workspace;
    const active = workspace.getActiveViewOfType(MarkdownView);
    if (active) return active;

    // 侧栏获得焦点时，优先保留原文档所在的分屏。
    const views = workspace.getLeavesOfType('markdown').map((leaf) => leaf.view)
      .filter((view): view is MarkdownView => view instanceof MarkdownView && !!view.file);
    const file = workspace.getActiveFile();
    if (views.includes(this.source) && (!file || this.source.file === file)) return this.source;
    return views.find((view) => view.file === file) || (views.length === 1 ? views[0] : null);
  }

  private scan(view: MarkdownView) {
    return view.getMode() === 'preview'
      ? this.plugin.figureRenderer.getScan(view.getViewData())
      : getEditorScan(view.editor);
  }

  updateView(force = false) {
    const view = this.getMarkdownView();
    const file = view?.file;
    const definitions = file ? this.scan(view).definitions : null;
    if (!force && view === this.source && file === this.file && definitions === this.definitions) return;
    this.source = view;
    this.file = file;
    this.definitions = definitions;

    const container = this.contentEl;
    container.empty();
    if (!definitions?.length) {
      container.createDiv({
        text: file ? t('No figures or tables found.') : t('Open a Markdown file to see figures and tables.'),
        cls: 'pandoc-no-content',
      });
      return;
    }

    const list = container.createDiv({ cls: 'pandoc-nav-container' });
    const settings = this.plugin.settings;
    definitions.forEach((def, index) => {
      const item = list.createDiv({ cls: 'pandoc-nav-item' });
      const issue = settings.enableIntegrityCheck && definitionIssue(def);
      if (issue) item.addClass('is-orphan');
      item.createSpan({
        cls: 'pandoc-nav-text',
        text: (formatLabel(def, settings) + ' ' + def.caption).trimEnd(),
      });
      item.title = issue ? issueMessage(issue) : t('Jump to definition');
      item.setAttribute('role', 'link');
      item.tabIndex = 0;
      item.onkeydown = (event) => {
        if (event.key === 'Enter') item.click();
      };
      item.onclick = () => {
        if (this.getMarkdownView() !== view || view.file !== file) return this.updateView();
        const latest = this.scan(view);
        const target = def.duplicate ? latest.definitions[index] : latest.defs.get(figureKey(def));
        if (!target || figureKey(target) !== figureKey(def)) return this.updateView();
        this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
        if (view.getMode() === 'preview') {
          view.previewMode.applyScroll(target.line);
        } else {
          const pos = { line: target.line, ch: 0 };
          view.editor.setCursor(pos);
          view.editor.scrollIntoView({ from: pos, to: pos }, true);
        }
      };
    });
  }
}
