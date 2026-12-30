import { StateEffect, StateField } from '@codemirror/state';
import type { EditorState, Range, Text, Transaction } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { Editor, editorLivePreviewField } from 'obsidian';

import { DEFAULT_SETTINGS } from '../settings';
import type { ReferenceListSettings } from '../settings';
import { createFigureLabel } from './figureLabel';
import {
  EditorScan,
  LabelIssue,
  LineSource,
  PandocType,
  editorLineSource,
  formatPlacement,
  scanEditor,
  updateScanLine,
} from './scanner';

// 注册时通过 .init(() => plugin.settings) 注入当前插件的设置对象。
export const figureSettingsField = StateField.define<ReferenceListSettings>({
  create: () => DEFAULT_SETTINGS,
  update: (value) => value,
});
export const refreshFigureLabels = StateEffect.define<void>();

function cmLineSource(doc: Text): LineSource {
  return { lineCount: doc.lines, line: (i) => doc.line(i) };
}

function updateScan(value: EditorScan, tr: Transaction): EditorScan {
  if (!tr.docChanged) return value;
  const oldDoc = tr.startState.doc;
  const doc = tr.newDoc;
  if (oldDoc.lines === doc.lines) {
    let first = oldDoc.length;
    let last = 0;
    tr.changes.iterChangedRanges((from, to) => {
      first = Math.min(first, from);
      last = Math.max(last, to);
    });
    const line = oldDoc.lineAt(first);
    if (last <= line.to) {
      const updated = updateScanLine(value, line.number - 1, line.text, doc.line(line.number));
      if (updated) return updated;
    }
  }
  // 换行、跨行编辑或围栏变化可能影响后续所有行。
  return scanEditor(cmLineSource(doc));
}

export const figureScanField = StateField.define<EditorScan>({
  create: (state) => scanEditor(cmLineSource(state.doc)),
  update: updateScan,
});

export function getCachedEditorScan(editor: Editor): EditorScan | undefined {
  const cm = (editor as Editor & { cm?: EditorView }).cm;
  return cm?.state.field(figureScanField, false);
}

export function getEditorScan(editor: Editor): EditorScan {
  // Obsidian 未公开 editor.cm，缺少扩展时仍可按行读取。
  return getCachedEditorScan(editor) ?? scanEditor(editorLineSource(editor));
}

class LabelWidget extends WidgetType {
  constructor(
    readonly displayText: string,
    readonly type: PandocType,
    readonly isDef: boolean,
    readonly targetLine: number | null,
    readonly issue: LabelIssue
  ) {
    super();
  }

  eq(other: LabelWidget) {
    return other.displayText === this.displayText &&
      other.type === this.type && other.isDef === this.isDef &&
      other.targetLine === this.targetLine && other.issue === this.issue;
  }

  toDOM(view: EditorView): HTMLElement {
    const jump = this.targetLine === null ? undefined : () => {
      const line = view.state.doc.line(this.targetLine + 1);
      view.dispatch({
        effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
        selection: { anchor: line.from },
      });
      view.focus();
    };
    return createFigureLabel(
      view.dom.ownerDocument, this.displayText, this.type, this.isDef, this.issue, jump
    );
  }
}

function buildDecorations(state: EditorState): DecorationSet {
  if (!state.field(editorLivePreviewField, false)) return Decoration.none;
  const settings = state.field(figureSettingsField);
  const scan = state.field(figureScanField);
  const widgets: Range<Decoration>[] = [];
  for (const p of scan.placements) {
    if (state.selection.ranges.some((r) => r.from <= p.to && r.to >= p.from)) continue;
    const { text, issue, targetLine } = formatPlacement(p, scan, settings);
    const widget = new LabelWidget(text, p.type, p.kind === 'def', targetLine, issue);
    widgets.push(Decoration.replace({ widget, inclusive: false }).range(p.from, p.to));
  }
  return Decoration.set(widgets);
}

export const figureDecorationField = StateField.define<DecorationSet>({
  create: buildDecorations,
  update(decorations, tr) {
    if (!tr.state.field(editorLivePreviewField, false)) return Decoration.none;
    if (tr.docChanged || tr.selection || !tr.startState.field(editorLivePreviewField, false) ||
        tr.effects.some((e) => e.is(refreshFigureLabels))) {
      return buildDecorations(tr.state);
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});
