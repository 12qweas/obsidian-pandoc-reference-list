import { App, MarkdownView, PluginManifest } from 'obsidian';
import ReferenceList from '../main';
import { ReferenceListView, viewType } from '../view';
import { PromiseCapability } from '../helpers';
import { getScopedSettings } from '../bib/bibManager';
import { isZoteroRunning } from '../bib/helpers';

jest.mock('obsidian', () => ({
  Plugin: class {
    app: unknown;
    constructor(instance: unknown) { this.app = instance; }
  },
  MarkdownView: class {},
  debounce: (fn: () => void) => Object.assign(fn, { cancel: jest.fn() }),
}), { virtual: true });
jest.mock('which', () => jest.fn());
jest.mock('shell-path', () => ({}));
jest.mock('../editorExtension', () => ({}));
jest.mock('../lang/helpers', () => ({ t: (text: string) => text }));
jest.mock('../markdownPostprocessor', () => ({}));
jest.mock('../settings', () => ({}));
jest.mock('../tooltip', () => ({}));
jest.mock('../view', () => ({
  viewType: 'references',
  ReferenceListView: class {
    setViewContent = jest.fn();
    setNoContentMessage = jest.fn();
    setMessage = jest.fn();
  },
}));
jest.mock('../bib/bibManager', () => ({ getScopedSettings: jest.fn() }));
jest.mock('../bib/helpers', () => ({ isZoteroRunning: jest.fn() }));
jest.mock('../citeSuggest/citeSuggest', () => ({}));
jest.mock('../figures/figureExtension', () => ({}));
jest.mock('../figures/figurePostprocessor', () => ({ FigureRenderer: class {} }));
jest.mock('../figures/figureSuggest', () => ({}));
jest.mock('../figures/figureNavView', () => ({ VIEW_TYPE_FIGURE_NAV: 'figures' }));

function setup() {
  const first = { path: 'first.md' };
  const second = { path: 'second.md' };
  const editor = Object.assign(Object.create(MarkdownView.prototype), { file: first });
  const side = new ReferenceListView(null, null);
  const sidebar = { view: side, detach: jest.fn() };
  const workspace = {
    getActiveViewOfType: jest.fn(() => editor),
    getActiveFile: jest.fn(() => editor.file),
    getLeavesOfType: (type: string) => type === viewType ? [sidebar] :
      type === 'markdown' ? [{ view: editor }] : [],
  };
  const cachedRead = jest.fn(async (file) => file.path);
  const plugin = new ReferenceList({ workspace, vault: { cachedRead } } as unknown as App, {} as PluginManifest);
  const getReferenceList = jest.fn(async (_file, content) => content);
  const manager = { getReferenceList, fileCache: new Map(), clearDocument: jest.fn(), destroy: jest.fn() };
  Object.assign(plugin, { bibManager: manager, settings: { pathToBibliography: 'library.json' } });
  return { first, second, editor, workspace, plugin, side, cachedRead, manager, getReferenceList };
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
  Reflect.deleteProperty(document.body, 'removeClass');
});

test('switching notes while a read is pending prevents formatting the old content', async () => {
  const { editor, second, cachedRead, getReferenceList, plugin, side } = setup();
  const read = new PromiseCapability<string>();
  cachedRead.mockReturnValueOnce(read.promise);
  const pending = plugin.processReferences();
  editor.file = second;
  await plugin.processReferences();
  read.resolve('old content');
  await pending;
  expect(getReferenceList).toHaveBeenCalledTimes(1);
  expect(side.setViewContent).toHaveBeenCalledTimes(1);
  expect(side.setViewContent).toHaveBeenCalledWith(second.path);
});

test('a slow render cannot overwrite a newer render of the same note', async () => {
  const { plugin, getReferenceList, side } = setup();
  const render = new PromiseCapability<string>();
  getReferenceList.mockReturnValueOnce(render.promise).mockResolvedValueOnce('latest');
  const pending = plugin.processReferences();
  await Promise.resolve();
  await plugin.processReferences();
  render.resolve('stale');
  await pending;
  expect(side.setViewContent).toHaveBeenCalledTimes(1);
  expect(side.setViewContent).toHaveBeenCalledWith('latest');
});

test('a late Zotero probe cannot replace the next note with an offline notice', async () => {
  const { editor, first, second, plugin, manager, getReferenceList, side } = setup();
  plugin.settings.pullFromZotero = true;
  manager.fileCache.set(first, { unresolvedKeys: new Set(['unknown']), resolvedKeys: new Set() });
  getReferenceList.mockResolvedValueOnce(null);
  const probe = new PromiseCapability<boolean>();
  const started = new PromiseCapability<void>();
  (isZoteroRunning as jest.Mock).mockImplementationOnce(() => {
    started.resolve();
    return probe.promise;
  });
  const pending = plugin.processReferences();
  await started.promise;
  editor.file = second;
  await plugin.processReferences();
  probe.resolve(false);
  await pending;
  expect(side.setViewContent).toHaveBeenCalledWith(second.path);
  expect(side.setMessage).not.toHaveBeenCalled();
});

test('sidebar focus keeps an open note, but a non-Markdown file clears the sidebar', async () => {
  const { first, second, plugin, workspace, side } = setup();
  workspace.getActiveViewOfType.mockReturnValue(null);
  await plugin.processReferences();
  expect(side.setViewContent).toHaveBeenCalledWith(first.path);
  workspace.getActiveFile.mockReturnValue(second);
  await plugin.processReferences();
  expect(side.setNoContentMessage).toHaveBeenCalledTimes(1);
});

test('a note can supply its own library without a global bibliography or a Zotero connection', async () => {
  const { plugin, first, getReferenceList, manager, side } = setup();
  plugin.settings.pathToBibliography = '';
  const scoped = { bibliography: 'local.json' };
  (getScopedSettings as jest.Mock).mockReturnValueOnce(scoped);
  await plugin.processReferences();
  expect(getReferenceList).toHaveBeenCalledWith(first, first.path, scoped);
  expect(isZoteroRunning).not.toHaveBeenCalled();
  await plugin.processReferences();
  expect(manager.clearDocument).toHaveBeenCalledWith(first);
  expect(side.setMessage).toHaveBeenCalledWith('Please provide the path to your bibliography file.');
});

test('only errors for the current request clear its cached bibliography', async () => {
  const { plugin, first, cachedRead, manager, side } = setup();
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const read = new PromiseCapability<string>();
  cachedRead.mockReturnValueOnce(read.promise);
  const pending = plugin.processReferences();
  await plugin.processReferences();
  read.reject(new Error('outdated'));
  await pending;
  expect(manager.clearDocument).not.toHaveBeenCalled();
  cachedRead.mockRejectedValueOnce(new Error('missing'));
  await plugin.processReferences();
  expect(error).toHaveBeenCalledTimes(1);
  expect(manager.clearDocument).toHaveBeenCalledWith(first);
  expect(side.setMessage).toHaveBeenCalledWith('Unable to refresh bibliography');
});

test('unloading during settings load prevents late registration and initialization', async () => {
  const { plugin } = setup();
  plugin.bibManager = undefined;
  const data = new PromiseCapability<object>();
  plugin.loadData = jest.fn(() => data.promise);
  Object.assign(document.body, { removeClass: jest.fn() });
  const styles = jest.spyOn(plugin, 'applyCssStyles');
  const loading = plugin.onload();
  plugin.onunload();
  data.resolve({});
  await loading;
  expect(styles).not.toHaveBeenCalled();
  expect(plugin.bibManager).toBeUndefined();
  expect(plugin.initPromise.settled).toBe(true);
});

test('unload invalidates pending work and ignores subsequent refreshes', async () => {
  const { plugin, cachedRead, manager, side } = setup();
  Object.assign(document.body, { removeClass: jest.fn() });
  const pending = plugin.processReferences();
  plugin.onunload();
  await pending;
  await plugin.processReferences();
  expect(cachedRead).toHaveBeenCalledTimes(1);
  expect(manager.getReferenceList).not.toHaveBeenCalled();
  expect(manager.destroy).toHaveBeenCalledTimes(1);
  expect(side.setViewContent).not.toHaveBeenCalled();
});
