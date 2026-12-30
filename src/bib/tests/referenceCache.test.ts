import { watch, existsSync } from 'fs';
import { TFile } from 'obsidian';
import type ReferenceList from '../../main';
import { PromiseCapability } from '../../helpers';
import type { CiteprocCite } from '../../parser/citeproc';
import { BibManager, getScopedSettings } from '../bibManager';
import { bibToCSL, getZBib, refreshZBib } from '../helpers';

jest.mock('obsidian', () => ({ TFile: class {} }), { virtual: true });
jest.mock('shell-path', () => ({}));
jest.mock('fs', () => ({ watch: jest.fn(), existsSync: jest.fn() }));
jest.mock('citeproc', () => ({ LANGS: { 'en-US': true }, LANG_BASES: {} }));
jest.mock('../../editorExtension', () => ({ setCiteKeyCache: { of: (v: unknown) => v } }));
jest.mock('../../lang/helpers', () => ({ t: (key: string) => key }));
jest.mock('../helpers', () => ({
  bibToCSL: jest.fn(), getBibPath: (file: string) => file,
  getZBib: jest.fn(), refreshZBib: jest.fn(),
}));

const entry = { id: 'smith', title: 'Example' };
const note = (path = 'note.md') => Object.assign(new TFile(), { path });

function setup() {
  const file = note();
  const dispatch = jest.fn();
  const rerender = jest.fn();
  const getMetadata = jest.fn();
  Object.assign(globalThis, { app: {
    vault: { getAbstractFileByPath: () => file, adapter: { getBasePath: () => 'vault' } },
    metadataCache: { getFileCache: getMetadata, getCache: getMetadata },
    workspace: { getLeavesOfType: () => [
      { view: { file, getMode: (): string => 'source', editor: { cm: { dispatch } } } },
      { view: { file, getMode: (): string => 'preview', previewMode: { rerender } } },
    ] },
  } });
  const plugin = {
    initPromise: new PromiseCapability<void>(),
    settings: {
      renderCitations: true, renderCitationsReadingMode: true, renderLinkCitations: true,
      pullFromZotero: false, pathToBibliography: '', zoteroGroups: [{ id: 5, lastUpdate: 1 }],
    },
    saveSettings: jest.fn(),
    processReferences: jest.fn(),
  };
  const manager = new BibManager(plugin as unknown as ReferenceList);
  const engine = {
    opt: { xclass: 'in-text' },
    rebuildProcessorState: jest.fn((items: CiteprocCite[]) =>
      items.map(({ citationID, properties }) => [citationID, properties.noteIndex, 'Smith'])),
    makeBibliography: jest.fn((): any => [
      { bibstart: '<div>', bibend: '</div>', entry_ids: [['smith']] },
      ['<div class="csl-entry">Smith</div>'],
    ]),
  };
  jest.spyOn(manager, 'buildEngine').mockReturnValue(engine);
  jest.spyOn(manager, 'getLangAndStyle').mockResolvedValue(undefined);
  const prepare = jest.spyOn(manager, 'prepBibHTML').mockImplementation((el) => el);
  const close = jest.fn();
  (watch as jest.Mock).mockReturnValue({ close, on: jest.fn() });
  (bibToCSL as jest.Mock).mockResolvedValue([entry]);
  plugin.initPromise.resolve();
  manager.initPromise.resolve();
  manager.engine = engine;
  manager.bibCache.set(entry.id, entry);
  return { file, manager, engine, plugin, dispatch, rerender, getMetadata, close, prepare };
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'app');
});

test('reuse formatted citations across prose edits and update unresolved keys and editor offsets', async () => {
  const { file, manager, engine, dispatch, plugin } = setup();
  const bib = await manager.getReferenceList(file, '[@smith] [@unknown]');
  expect(bib.querySelector<HTMLElement>('.csl-entry').dataset.citekey).toBe('smith');
  expect(await manager.getReferenceList(file, '[@smith] [@unknown]')).toBe(bib);
  expect(dispatch).toHaveBeenCalledTimes(1);
  plugin.settings.renderCitations = false;
  await manager.getReferenceList(file, '[@smith] [@unknown]');
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(await manager.getReferenceList(file, 'abc\r\n[@smith] [@new]')).toBe(bib);
  const cache = manager.fileCache.get(file);
  expect(cache.citations[0].from).toBe(5);
  expect(cache.editorCitations.get(4)).toBe(cache.citations[0]);
  expect(cache.unresolvedKeys).toEqual(new Set(['new']));
  expect(manager.getResolution(file.path, 'unknown').isUnresolved).toBe(false);
  expect(engine.rebuildProcessorState).toHaveBeenCalledTimes(1);
  expect(engine.makeBibliography).toHaveBeenCalledTimes(1);
  await manager.getReferenceList(file, '[@smith, p. 9]');
  expect(engine.rebuildProcessorState).toHaveBeenCalledTimes(2);
});

test('same raw offsets with a different line ending still update the editor index', async () => {
  const { file, manager, engine, dispatch } = setup();
  await manager.getReferenceList(file, 'a\n[@smith]');
  await manager.getReferenceList(file, '\r\n[@smith]');
  const cache = manager.fileCache.get(file);
  expect([...cache.editorCitations.keys()]).toEqual([1]);
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(engine.makeBibliography).toHaveBeenCalledTimes(1);
});

test('a line change at the same offset updates reading sections without reformatting', async () => {
  const { file, manager, engine } = setup();
  await manager.getReferenceList(file, 'a [@smith]');
  expect(manager.getCitationsForSection(file.path, 0, 0)).toHaveLength(1);
  await manager.getReferenceList(file, 'a\n[@smith]');
  expect(manager.getCitationsForSection(file.path, 0, 0)).toEqual([]);
  expect(manager.getCitationsForSection(file.path, 1, 1)).toHaveLength(1);
  expect(engine.makeBibliography).toHaveBeenCalledTimes(1);
});

test('removing the final citation clears both preview and editor just once', async () => {
  const { file, manager, dispatch, rerender } = setup();
  await manager.getReferenceList(file, '[@smith]');
  await manager.getReferenceList(file, '(@fig:smith)');
  await manager.getReferenceList(file, '');
  expect(manager.getCacheForPath(file.path)).toBeNull();
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(dispatch).toHaveBeenLastCalledWith({ effects: null });
  expect(rerender).toHaveBeenCalledTimes(2);
});

test('note-only styles retain formatted citations, even without a bibliography', async () => {
  const { file, manager, engine } = setup();
  engine.opt.xclass = 'note';
  engine.makeBibliography.mockReturnValue(false);
  expect(await manager.getReferenceList(file, '[@smith] [@smith]')).toBeNull();
  expect(manager.getNoteForNoteIndex(file, '2')[0].textContent).toBe('Smith');
  expect(manager.getNoteForNoteIndex(file, '3')).toBeNull();
  expect(manager.getCitationsForSection(file.path, 0, 2).map((c) => c.noteIndex)).toEqual([1, 2]);
  expect(manager.getCitationsForSection(file.path, 1, 2)).toEqual([]);
  expect(manager.getBibForCiteKey(file, 'smith')).toBeNull();
});

test('a stale slow bibliography cannot replace the latest result for the same note', async () => {
  const { file, manager } = setup();
  const started = new PromiseCapability<void>();
  const result = new PromiseCapability<typeof entry[]>();
  (bibToCSL as jest.Mock).mockImplementationOnce(() => {
    started.resolve();
    return result.promise;
  });
  const stale = manager.getReferenceList(file, '[@smith]', { bibliography: 'slow.json' });
  await started.promise;
  await manager.getReferenceList(file, '[@missing]');
  result.resolve([entry]);
  expect(await stale).toBeNull();
  expect(manager.fileCache.get(file).unresolvedKeys).toEqual(new Set(['missing']));
  expect(watch).not.toHaveBeenCalled();
});

test('shared watcher is released after the final document and pending callbacks are cancelled', async () => {
  jest.useFakeTimers();
  const { file, manager, close, plugin } = setup();
  const second = note('two.md');
  const scoped = { bibliography: 'shared.json' };
  await manager.getReferenceList(file, '[@smith]', scoped);
  await manager.getReferenceList(second, '[@smith]', scoped);
  expect(watch).toHaveBeenCalledTimes(1);
  expect(bibToCSL).toHaveBeenCalledTimes(1);
  manager.clearDocument(file);
  expect(close).not.toHaveBeenCalled();
  (watch as jest.Mock).mock.calls[0][1]();
  manager.clearDocument(second);
  expect(close).toHaveBeenCalledTimes(1);
  jest.runAllTimers();
  expect(plugin.processReferences).not.toHaveBeenCalled();
  expect(manager.watcherCache.size).toBe(0);
});

test('completion uses the note library before the first citation and shares the pending read', async () => {
  const { manager, file, getMetadata } = setup();
  getMetadata.mockReturnValue({ frontmatter: { bibliography: 'local.json' } });
  manager.setFuse([{ id: 'global', title: 'Global' }]);
  const result = new PromiseCapability<typeof entry[]>();
  (bibToCSL as jest.Mock).mockReturnValueOnce(result.promise);
  const first = manager.getSuggestionIndex(file);
  const second = manager.getSuggestionIndex(file);
  expect(manager.fileCache.size).toBe(0);
  expect(manager.buildEngine).not.toHaveBeenCalled();
  expect(watch).not.toHaveBeenCalled();
  result.resolve([entry]);
  const fuse = await first;
  expect(fuse.search('smith')[0].item).toEqual(entry);
  expect(fuse.search('global')).toEqual([]);
  expect(await second).toBe(fuse);
  expect(await manager.getSuggestionIndex(file)).toBe(fuse);
  expect(bibToCSL).toHaveBeenCalledTimes(1);
  manager.releaseSuggestions();
  await manager.getReferenceList(file, '[@smith]');
  expect(await manager.getSuggestionIndex(file)).toBe(manager.fileCache.get(file).source.fuse);
  expect(bibToCSL).toHaveBeenCalledTimes(2);
  getMetadata.mockReturnValue({ frontmatter: { lang: 'fr' } });
  expect(await manager.getSuggestionIndex(file)).toBe(manager.fuse);
});

test('closing a menu discards late completions and a failed scoped read can be retried', async () => {
  const { manager, file, getMetadata } = setup();
  getMetadata.mockReturnValue({ frontmatter: { bibliography: 'local.json' } });
  const delayed = manager.getSuggestionIndex(file);
  manager.releaseSuggestions();
  expect(await delayed).toBeUndefined();
  (bibToCSL as jest.Mock).mockRejectedValueOnce(new Error('missing'));
  await expect(manager.getSuggestionIndex(file)).rejects.toThrow('missing');
  expect((await manager.getSuggestionIndex(file)).search('smith')).toHaveLength(1);
  expect(watch).not.toHaveBeenCalled();
});

test('invalid settings are ignored and local bibliography paths resolve relative to the note', () => {
  const { getMetadata } = setup();
  const file = note('folder/note.md');
  getMetadata.mockReturnValue({ frontmatter: { bibliography: [], csl: true, lang: 1 } });
  expect(getScopedSettings(file)).toBeNull();
  (existsSync as jest.Mock).mockReturnValue(true);
  getMetadata.mockReturnValue({ frontmatter: { bibliography: ' refs.json ', 'citation-language': ' fr ' } });
  const scoped = getScopedSettings(file);
  expect(scoped.bibliography.replace(/\\/g, '/')).toBe('vault/folder/refs.json');
  expect(scoped.lang).toBe('fr');
});

test('a failed global load releases pending readers and allows a later retry', async () => {
  const { manager, file, plugin, close } = setup();
  plugin.settings.pathToBibliography = 'global.json';
  (bibToCSL as jest.Mock).mockRejectedValueOnce(new Error('invalid path'));
  await expect(manager.reinit(true)).rejects.toThrow('invalid path');
  expect(manager.initPromise.settled).toBe(true);
  await manager.reinit(true);
  expect(await manager.getReferenceList(file, '[@smith]')).toBeTruthy();
  manager.clearDocument(file);
  expect(close).not.toHaveBeenCalled();
  manager.destroy();
  expect(close).toHaveBeenCalledTimes(1);
  expect(await manager.getReferenceList(file, '[@smith]')).toBeNull();
});

test('only a downloaded library advances the sync cursor and unchanged data skips refresh', async () => {
  const { manager, plugin } = setup();
  plugin.settings.pullFromZotero = true;
  (getZBib as jest.Mock).mockResolvedValueOnce([entry]);
  (refreshZBib as jest.Mock).mockResolvedValue(null);
  await manager.reinit(true, true);
  expect(refreshZBib).toHaveBeenCalledWith(undefined, undefined, 5, 1);
  expect(plugin.settings.zoteroGroups[0].lastUpdate).toBe(1);
  expect(plugin.saveSettings).not.toHaveBeenCalled();
  expect(plugin.processReferences).not.toHaveBeenCalled();
  (getZBib as jest.Mock).mockImplementationOnce(async (_port, _dir, _id, _cached, downloaded) => {
    downloaded();
    return [entry];
  });
  await manager.reinit(true);
  expect(plugin.settings.zoteroGroups[0].lastUpdate).toBeGreaterThan(1);
  expect(plugin.saveSettings).toHaveBeenCalledTimes(1);
});
