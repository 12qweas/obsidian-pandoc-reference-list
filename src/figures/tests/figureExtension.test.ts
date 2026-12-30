import { EditorState, StateEffect, Text } from '@codemirror/state';
import type { Editor } from 'obsidian';
import { editorLivePreviewField } from 'obsidian';
import {
  figureDecorationField, figureScanField, figureSettingsField,
  getEditorScan, refreshFigureLabels,
} from '../figureExtension';
import { scanEditor } from '../scanner';
import { DEFAULT_SETTINGS } from '../../settings';

jest.mock('obsidian', () => {
  const { StateField } = jest.requireActual('@codemirror/state');
  return {
    editorLivePreviewField: StateField.define({
      create: () => true,
      update: (value: boolean, tr: any) => {
        const toggle = tr.effects.find((effect: any) => typeof effect.value === 'boolean');
        return toggle ? toggle.value : value;
      },
    }),
  };
}, { virtual: true });
jest.mock('../../settings', () => ({ DEFAULT_SETTINGS: {
  figurePrefix: '图', tablePrefix: '表', enableIntegrityCheck: true, enableClickToJump: true,
} }));

function stateFor(doc: string) {
  return EditorState.create({
    doc,
    extensions: [
      editorLivePreviewField, figureSettingsField.init(() => ({ ...DEFAULT_SETTINGS })),
      figureScanField, figureDecorationField,
    ],
  });
}

function labels(state: EditorState) {
  const results: Array<{displayText: string; targetLine: number | null}> = [];
  state.field(figureDecorationField).between(0, state.doc.length, (_, __, d) => {
    results.push(d.spec.widget);
  });
  return results;
}

test('creates widgets on open and responds to preview and setting changes without rescanning', () => {
  let state = stateFor('Text\n{#fig:id}\n(@fig:id)');
  const scan = state.field(figureScanField);
  expect(labels(state).map((l) => l.displayText)).toEqual(['图1', '(图1)']);
  expect(labels(state)[1].targetLine).toBe(1);
  const toggle = StateEffect.define<boolean>();
  state = state.update({ effects: toggle.of(false) }).state;
  expect(labels(state)).toEqual([]);
  state = state.update({ effects: toggle.of(true) }).state;
  expect(labels(state)).toHaveLength(2);
  const settings = state.field(figureSettingsField);
  settings.figurePrefix = 'Fig. ';
  settings.enableClickToJump = false;
  state = state.update({ effects: refreshFigureLabels.of() }).state;
  expect(labels(state)[1]).toMatchObject({ displayText: '(Fig. 1)', targetLine: null });
  expect(state.field(figureScanField)).toBe(scan);
});

test('incremental updates agree with a fresh scan across edits and Markdown boundaries', () => {
  let state = stateFor('intro\n![A](a){#fig:x}\nmore\n(@fig:x)\nlast');
  for (const [number, text] of [
    [1, '📌 lead'], [3, ': Title {#tbl:x}'], [4, '（@tbl:x） (@fig:x)'],
    [2, 'plain'], [3, '~~~md'], [5, '~~~'], [4, '(@tbl:x)'], [3, ''],
    [5, 'last'], [1, '---'], [2, '---'], [3, '![A](a){#fig:x}\n(@fig:x)'],
    [1, 'title'], [2, 'subheading'], [6, '{#fig:x}'],
  ] as const) {
    const { from, to } = state.doc.line(number);
    state = state.update({ changes: { from, to, insert: text } }).state;
    const full = scanEditor({ lineCount: state.doc.lines, line: (n) => state.doc.line(n) });
    expect(state.field(figureScanField)).toEqual(full);
  }
  state = state.update({ changes: [{from: 0, insert: 'x'}, {from: state.doc.length, insert: 'z'}] }).state;
  expect(state.field(figureScanField)).toEqual(
    scanEditor({ lineCount: state.doc.lines, line: (n) => state.doc.line(n) })
  );
});

test('a normal edit reads one line in 5000 and completion reuses its scan', () => {
  let state = stateFor('intro\n' + 'text\n'.repeat(4997) + '{#fig:x}\n(@fig:x)');
  const original = state.field(figureScanField);
  const line = jest.spyOn(Text.prototype, 'line');
  try {
    state = state.update({ selection: { anchor: 3 } }).state;
    expect(state.field(figureScanField)).toBe(original);
    expect(line).not.toHaveBeenCalled();
    state = state.update({ changes: { from: 1, insert: 'new' } }).state;
    const editor = { cm: { state } } as unknown as Editor;
    const scan = getEditorScan(editor);
    expect(scan).toBe(state.field(figureScanField));
    expect(scan.definitions).toBe(original.definitions);
    expect(scan.placements[0].from).toBe(original.placements[0].from + 3);
    expect(line).toHaveBeenCalledTimes(1);
  } finally {
    line.mockRestore();
  }
});
