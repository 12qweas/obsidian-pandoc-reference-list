import { MarkdownPostProcessorContext, MarkdownView } from 'obsidian';

import type ReferenceList from '../main';
import { createFigureLabel } from './figureLabel';
import { EditorScan, FigurePlacement, editorLineSource, formatPlacement, scanEditor } from './scanner';

/** 阅读模式按区块渲染，编号和跳转仍取自整篇文档。仅缓存最近一次的源码。 */
export class FigureRenderer {
  private source: string;
  private normalized: string;
  private scan: EditorScan;

  constructor(private plugin: ReferenceList) {}

  getScan(source: string): EditorScan {
    if (this.scan && source === this.source) return this.scan;
    this.source = source;
    this.normalized = source.replace(/\r\n?/g, '\n');
    const lines = this.normalized.split('\n');
    this.scan = scanEditor(editorLineSource({
      lineCount: () => lines.length,
      getLine: (i) => lines[i],
    }));
    return this.scan;
  }

  private jumpTo(span: HTMLElement, path: string, line: number) {
    // 两个分屏可以显示同一文件，跳转应只作用于点击所在的预览。
    for (const { view } of this.plugin.app.workspace.getLeavesOfType('markdown')) {
      if (view instanceof MarkdownView && view.file?.path === path &&
          view.previewMode.containerEl.contains(span)) {
        view.previewMode.applyScroll(line);
        return;
      }
    }
  }

  process = (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    if (!/(?:fig|tbl):/.test(el.textContent)) return;
    const section = ctx.getSectionInfo(el);
    if (!section) return;
    const scan = this.getScan(section.text);
    const candidates = new Map<string, FigurePlacement[]>();
    let low = 0;
    let high = scan.placements.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (scan.placements[mid].line < section.lineStart) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < scan.placements.length; i++) {
      const p = scan.placements[i];
      if (p.line > section.lineEnd) break;
      const raw = this.normalized.slice(p.from, p.to);
      if (!candidates.has(raw)) candidates.set(raw, []);
      candidates.get(raw).push(p);
    }
    if (!candidates.size) return;
    for (const queue of candidates.values()) queue.reverse();

    const doc = el.ownerDocument;
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let node: Node;
    while ((node = walker.nextNode())) {
      if (!node.parentElement?.closest('code, pre, a, .math, .pandoc-widget, .pandoc-citation')) {
        nodes.push(node as Text);
      }
    }
    for (const node of nodes) {
      const text = node.data;
      if (!/(?:fig|tbl):/.test(text)) continue;
      const frag = doc.createDocumentFragment();
      let offset = 0;
      while (candidates.size) {
        let index = -1;
        let key: string;
        for (const raw of candidates.keys()) {
          const pos = text.indexOf(raw, offset);
          if (pos !== -1 && (index === -1 || pos < index || (pos === index && raw.length > key.length))) {
            index = pos;
            key = raw;
          }
        }
        // 仅在同一文本节点中完整匹配源码，避免破坏链接和富文本标题。
        if (index === -1) break;
        const queue = candidates.get(key);
        const p = queue.pop();
        if (!queue.length) candidates.delete(key);
        const label = formatPlacement(p, scan, this.plugin.settings);
        const jump = label.targetLine === null ? undefined :
          () => this.jumpTo(span, ctx.sourcePath, label.targetLine);
        const span: HTMLElement = createFigureLabel(
          doc, label.text, p.type, p.kind === 'def', label.issue, jump
        );
        frag.append(text.slice(offset, index), span);
        offset = index + key.length;
      }
      if (offset) {
        frag.append(text.slice(offset));
        node.replaceWith(frag);
      }
    }
  };
}
