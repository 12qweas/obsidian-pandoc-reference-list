import type { App, Editor, EditorSuggestContext, TFile } from 'obsidian';
import type ReferenceList from '../../main';
import { noteBibliography } from '../../bib/bibManager';
import { getCachedEditorScan } from '../../figures/figureExtension';
import { CiteSuggest } from '../citeSuggest';

jest.mock('obsidian', () => ({
  EditorSuggest: class {
    suggestEl = { addClass: jest.fn() };
    scope = { register: jest.fn() };
    setInstructions() {}
    close() {}
  },
  Platform: { isMacOS: false },
}), { virtual: true });
jest.mock('../../bib/bibManager', () => ({ noteBibliography: jest.fn() }));
jest.mock('../../figures/figureExtension', () => ({ getCachedEditorScan: jest.fn() }));

function setup(line = '@sm') {
  const editor = {
    getLine: jest.fn(() => line),
    getRange: jest.fn(() => '@sm'),
    replaceRange: jest.fn(),
  } as unknown as Editor;
  const file = { path: 'paper.md' } as TFile;
  const refreshGlobalZBib = jest.fn();
  const releaseSuggestions = jest.fn();
  const getSuggestionIndex = jest.fn();
  const plugin = {
    settings: { enableCiteKeyCompletion: true, pullFromZotero: true },
    initPromise: { settled: true },
    bibManager: { refreshGlobalZBib, releaseSuggestions, getSuggestionIndex },
  } as unknown as ReferenceList;
  const suggest = new CiteSuggest({} as App, plugin);
  const context: EditorSuggestContext = {
    file, editor, query: 'sm',
    start: { line: 0, ch: line.indexOf('@') },
    end: { line: 0, ch: line.indexOf('@') + 3 },
  };
  return { suggest, context, editor, file, refreshGlobalZBib, releaseSuggestions, getSuggestionIndex };
}

const choice = { item: { id: 'smith', title: 'Example' }, refIndex: 0 };

afterEach(() => {
  jest.resetAllMocks();
  jest.restoreAllMocks();
});

test('a scoped note does not trigger a Zotero refresh, and figure keys are reserved', () => {
  const { suggest, editor, file, context, refreshGlobalZBib } = setup();
  (noteBibliography as jest.Mock).mockReturnValue('paper.json');
  expect(suggest.onTrigger(context.end, editor, file).query).toBe('sm');
  expect(refreshGlobalZBib).not.toHaveBeenCalled();
  (noteBibliography as jest.Mock).mockReturnValue(undefined);
  for (const value of ['@fig:one', '@tbl:one', 'email@host', '@fig']) {
    (editor.getLine as jest.Mock).mockReturnValue(value);
    expect(suggest.onTrigger({ line: 0, ch: value.length }, editor, file)).toBeNull();
  }
  expect(refreshGlobalZBib).not.toHaveBeenCalled();
});

test('code examples and frontmatter never request suggestions or a Zotero refresh', () => {
  const inline = setup('`example @sm`');
  expect(inline.suggest.onTrigger(inline.context.end, inline.editor, inline.file)).toBeNull();
  expect(inline.refreshGlobalZBib).not.toHaveBeenCalled();
  const { suggest, editor, file, context, refreshGlobalZBib } = setup();
  (getCachedEditorScan as jest.Mock).mockReturnValue({ excludedLines: new Set([0]) });
  expect(suggest.onTrigger(context.end, editor, file)).toBeNull();
  expect(refreshGlobalZBib).not.toHaveBeenCalled();
});

test('the completion editor receives the insertion and existing brackets stay single', () => {
  const { suggest, context, editor, releaseSuggestions } = setup('[@sm]');
  suggest.context = context;
  suggest.selectSuggestion(choice, new KeyboardEvent('keydown', { ctrlKey: true }));
  expect(editor.replaceRange).toHaveBeenCalledWith('@smith', context.start, context.end);
  expect(releaseSuggestions).toHaveBeenCalledTimes(1);
  const other = setup();
  suggest.context = other.context;
  suggest.selectSuggestion(choice, new KeyboardEvent('keydown', { metaKey: true }));
  expect(other.editor.replaceRange).toHaveBeenCalledWith('[@smith]', other.context.start, other.context.end);
  expect(editor.replaceRange).toHaveBeenCalledTimes(1);
});

test('a stale completion cannot overwrite a changed range', () => {
  const { suggest, context, editor, releaseSuggestions } = setup();
  suggest.context = context;
  (editor.getRange as jest.Mock).mockReturnValue('new');
  suggest.selectSuggestion(choice, new KeyboardEvent('keydown'));
  expect(editor.replaceRange).not.toHaveBeenCalled();
  expect(releaseSuggestions).toHaveBeenCalledTimes(1);
});

test('late results are ignored after a newer query or close', async () => {
  const { suggest, context, getSuggestionIndex } = setup();
  const search = jest.fn(() => [choice]);
  getSuggestionIndex.mockResolvedValue({ search });
  const stale = suggest.getSuggestions(context);
  const current = suggest.getSuggestions({ ...context, query: 'smi' });
  expect(await stale).toBeNull();
  expect(await current).toEqual([choice]);
  const closed = suggest.getSuggestions(context);
  suggest.close();
  expect(await closed).toBeNull();
  expect(search).toHaveBeenCalledTimes(1);
  expect(search).toHaveBeenCalledWith('smi', { limit: 20 });
});

test('a failed Zotero refresh releases the refresh lock', async () => {
  const { suggest, refreshGlobalZBib } = setup();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  refreshGlobalZBib.mockRejectedValueOnce(new Error('offline'));
  await suggest.refreshZBib();
  await suggest.refreshZBib();
  expect(refreshGlobalZBib).toHaveBeenCalledTimes(2);
});
