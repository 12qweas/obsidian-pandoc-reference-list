import type { Editor, EditorPosition, EditorSuggestContext } from 'obsidian';
import type ReferenceList from '../../main';
import { FigureTableSuggest } from '../figureSuggest';
import { editorLineSource, scanEditor } from '../scanner';

jest.mock('obsidian', () => ({ EditorSuggest: class {} }), { virtual: true });
jest.mock('../figureExtension', () => ({
  getEditorScan: (editor: Editor) => {
    const scanner = jest.requireActual('../scanner');
    return scanner.scanEditor(scanner.editorLineSource(editor));
  },
}));

const definitions = ['![地质图](a){#fig:sample}', ': 数据 {#tbl:sample}'];
const doc = scanEditor(editorLineSource({
  getLine: (n) => definitions[n], lineCount: () => definitions.length,
}));

function setup(input: string, enableAutoBrackets = true) {
  const suggest = new FigureTableSuggest({settings: {enableAutoBrackets}} as ReferenceList);
  const cursor = { line: 2, ch: input.indexOf('|') };
  let line = input.replace('|', '');
  const editor = {
    getLine: (n: number) => n === 2 ? line : definitions[n],
    lineCount: () => 3,
    replaceRange(text: string, from: EditorPosition, to: EditorPosition) {
      line = line.slice(0, from.ch) + text + line.slice(to.ch);
    },
  } as Editor;
  const trigger = suggest.onTrigger(cursor, editor);
  if (trigger) suggest.context = { ...trigger, editor } as EditorSuggestContext;
  return { suggest, trigger, result: () => line };
}

test.each([
  ['@fig:sa|', '(@fig:sample)'],
  ['(@fig:sa|)', '(@fig:sample)'],
  ['(@fig:sa|', '(@fig:sample)'],
  ['（@fig:sa|', '（@fig:sample）'],
  ['@fig:sa|）', '（@fig:sample）'],
  ['见（@fig:sa| a）', '见（@fig:sample a）'],
  ['(@fig:sa|mple)', '(@fig:sample)'],
  ['@| next', '(@fig:sample) next'],
  ['@|text', '(@fig:sample)text'],
])('does not add duplicate brackets or overwrite adjacent content in %s', (input, expected) => {
  const { suggest, result } = setup(input);
  suggest.selectSuggestion(doc.definitions[0]);
  expect(result()).toBe(expected);
});

test('a stale result does not overwrite a new query', () => {
  const { suggest, result } = setup('@fig:sa|');
  const { editor, start, end } = suggest.context;
  editor.replaceRange('@tbl:sa', start, end);
  suggest.selectSuggestion(doc.definitions[0]);
  expect(result()).toBe('@tbl:sa');
});

test('respects the bracket preference and filters captions by type', () => {
  const { suggest, result } = setup('@tbl:数据|', false);
  const results = suggest.getSuggestions(suggest.context);
  expect(results.map((def) => def.type)).toEqual(['tbl']);
  suggest.selectSuggestion(results[0]);
  expect(result()).toBe('@tbl:sample');
  const all = setup('@|').suggest;
  expect(all.getSuggestions(all.context)).toHaveLength(2);
});

test.each(['@Smith2022|', '@figure2020|', 'example@fig:sa|', '\\@fig:sa|', '`@fig:sa|`'])(
  'ignores unrelated input %s',
  (input) => expect(setup(input).trigger).toBeNull()
);
