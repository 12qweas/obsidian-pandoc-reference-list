import { EditorView } from '@codemirror/view';
import CSL from 'citeproc';
import type ReferenceList from '../main';
import { PartialCSLEntry } from './types';
import Fuse from 'fuse.js';
import {
  bibToCSL,
  getBibPath,
  getCSLLocale,
  getCSLStyle,
  getItemJSONFromCiteKeys,
  getZBib,
  refreshZBib,
} from './helpers';
import {
  PromiseCapability,
  copyElToClipboard,
  getVaultRoot,
} from '../helpers';
import {
  RenderedCitation,
  Segment,
  getMarkdownCitationSegments,
  getCitations,
} from '../parser/parser';
import { citationsForSection, indexCitations } from '../parser/citationIndex';
import LRUCache from 'lru-cache';
import { Keymap, MarkdownView, TFile, setIcon } from 'obsidian';
import { cite } from '../parser/citeproc';
import { setCiteKeyCache } from '../editorExtension';
import equal from 'fast-deep-equal';
import { t } from '../lang/helpers';
import path from 'path';
import { FSWatcher, watch, existsSync } from 'fs';

const defaultStyle = 'https://raw.githubusercontent.com/citation-style-language/styles/master/apa.csl';

const fuseSettings = {
  includeMatches: true,
  threshold: 0.35,
  minMatchCharLength: 2,
  keys: [
    { name: 'id', weight: 0.7 },
    { name: 'title', weight: 0.3 },
  ],
};

interface ScopedSettings {
  style?: string;
  lang?: string;
  bibliography?: string;
}

export interface FileCache extends ReturnType<typeof indexCitations> {
  keys: Set<string>;
  resolvedKeys: Set<string>;
  unresolvedKeys: Set<string>;
  bib: HTMLElement;
  citations: RenderedCitation[];
  segments: Segment[][];
  renderOptions: {
    live: boolean;
    reading: boolean;
    links: boolean;
  };
  citeBibMap: Map<string, string>;

  settings: ScopedSettings | null;

  source: {
    bibPath?: string;
    bibCache: Map<string, PartialCSLEntry>;
    fuse?: Fuse<PartialCSLEntry>;
    engine?: any;
  };
}

function textSetting(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

export function noteBibliography(file: TFile) {
  return file && textSetting(app.metadataCache.getFileCache(file)?.frontmatter?.bibliography);
}

export function getScopedSettings(file: TFile): ScopedSettings {
  const metadata = app.metadataCache.getFileCache(file);
  const output: ScopedSettings = {};

  if (!metadata?.frontmatter) {
    return null;
  }

  const { frontmatter } = metadata;

  output.bibliography = textSetting(frontmatter.bibliography);
  output.style = textSetting(frontmatter.csl) || textSetting(frontmatter['citation-style']);
  output.lang = textSetting(frontmatter.lang) || textSetting(frontmatter['citation-language']);

  if (Object.values(output).every((v) => !v)) {
    return null;
  }

  if (output.bibliography && !path.isAbsolute(output.bibliography)) {
    const local = path.join(getVaultRoot(), path.dirname(file.path), output.bibliography);
    if (existsSync(local)) output.bibliography = local;
  }

  return output;
}

function extractRawLocales(style: string, localeName?: string) {
  const locales = ['en-US'];
  if (localeName) {
    locales.push(localeName);
  }
  if (style) {
    const matches = style.match(/locale="[^"]+"/g);
    if (matches) {
      for (const match of matches) {
        const vals = match.slice(0, -1).slice(8).split(/\s+/);
        for (const val of vals) {
          locales.push(val);
        }
      }
    }
  }
  return normalizeLocales(locales);
}

function normalizeLocales(locales: string[]) {
  const obj: Record<string, boolean> = {};
  for (let locale of locales) {
    locale = locale.split('-').slice(0, 2).join('-');
    if (CSL.LANGS[locale]) {
      obj[locale] = true;
    } else {
      locale = locale.split('-')[0];
      if (CSL.LANG_BASES[locale]) {
        locale = CSL.LANG_BASES[locale].split('_').join('-');
        obj[locale] = true;
      }
    }
  }
  return Object.keys(obj);
}

export class BibManager {
  plugin: ReferenceList;
  fileCache: LRUCache<TFile, FileCache>;
  initPromise: PromiseCapability<void>;

  langCache: Map<string, string> = new Map();
  styleCache: Map<string, string> = new Map();

  bibCache: Map<string, PartialCSLEntry> = new Map();
  fuse: Fuse<PartialCSLEntry>;
  engine: any;

  zCitekeyToLinks: Map<string, string> = new Map();
  zCitekeyToPDFLinks: Map<string, string[]> = new Map();

  watcherCache = new Map<string, FSWatcher>();
  private watcherTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private globalBibPath?: string;
  private loading = false;
  private requests = new WeakMap<TFile, symbol>();
  private pendingLibraries = new Map<string, Promise<FileCache['source']>>();
  private suggestion?: {
    note: string;
    bibliography: string;
    source: Promise<FileCache['source']>;
  };

  constructor(plugin: ReferenceList) {
    this.plugin = plugin;
    this.initPromise = new PromiseCapability();
    this.fileCache = new LRUCache({
      max: 10,
      disposeAfter: ({ source }, file, reason) => {
        if (this.plugin && reason === 'evict') this.dispatchResult(file, null);
        const filePath = source.bibPath;
        if (!filePath || filePath === this.globalBibPath) return;
        for (const entry of this.fileCache.values()) {
          if (entry.source.bibPath === filePath) return;
        }
        this.clearWatcher(filePath);
      },
    });
  }

  destroy() {
    this.plugin = null;
    this.initPromise.resolve();
    this.requests = new WeakMap();
    this.fileCache.clear();
    this.clearSource();
    this.langCache.clear();
    this.styleCache.clear();
  }

  private clearSource() {
    this.suggestion = undefined;
    this.pendingLibraries.clear();
    this.globalBibPath = undefined;
    for (const filePath of this.watcherCache.keys()) this.clearWatcher(filePath);
    this.bibCache.clear();
    this.zCitekeyToLinks.clear();
    this.zCitekeyToPDFLinks.clear();
    this.fuse = null;
    this.engine = null;
  }

  private clearWatcher(filePath: string) {
    this.suggestion = undefined;
    clearTimeout(this.watcherTimers.get(filePath));
    this.watcherTimers.delete(filePath);
    this.watcherCache.get(filePath)?.close();
    this.watcherCache.delete(filePath);
  }

  private watchBibliography(filePath: string) {
    if (!filePath || this.watcherCache.has(filePath)) return;
    try {
      const watcher = watch(filePath, () => {
        // A save can replace the file by renaming it. Reopen the watcher
        // after the write burst so it follows the new file as well.
        clearTimeout(this.watcherTimers.get(filePath));
        this.watcherTimers.set(filePath, setTimeout(async () => {
          this.clearWatcher(filePath);
          if (!this.plugin) return;
          try {
            if (filePath === this.globalBibPath) {
              await this.reinit(true);
            } else {
              for (const [file, entry] of Array.from(this.fileCache.entries())) {
                if (entry.source.bibPath === filePath) this.clearDocument(file);
              }
            }
            await this.plugin?.processReferences();
          } catch (error) {
            console.error('Error reloading bibliography', error);
          }
        }, 100));
      });
      watcher.on('error', (error) => {
        if (this.watcherCache.get(filePath) === watcher) this.clearWatcher(filePath);
        console.error('Error watching bibliography', error);
      });
      this.watcherCache.set(filePath, watcher);
    } catch (error) {
      console.error('Error watching bibliography', error);
    }
  }

  clearDocument(file: TFile) {
    this.requests.delete(file);
    if (!this.fileCache.has(file)) return;
    this.fileCache.delete(file);
    this.dispatchResult(file, null);
  }

  private clearDocuments() {
    this.suggestion = undefined;
    this.pendingLibraries.clear();
    this.requests = new WeakMap();
    for (const file of Array.from(this.fileCache.keys())) this.clearDocument(file);
  }

  async reinit(clearCache: boolean, startup = false) {
    // Serialize refreshes and always release readers, even on invalid paths.
    while (this.loading && this.plugin) await this.initPromise.promise;
    if (!this.plugin) return;
    this.loading = true;
    if (this.initPromise.settled) this.initPromise = new PromiseCapability();
    try {
      this.clearDocuments();
      this.engine = null;
      if (clearCache) this.clearSource();

      if (this.plugin.settings.pullFromZotero) {
        if (startup) {
          await this.loadGlobalZBib(true);
          if (this.plugin) await this.refreshGlobalZBib(false);
        } else if (clearCache || !this.fuse) {
          await this.loadGlobalZBib(false);
        } else {
          this.engine = await this.createEngine(this.bibCache);
        }
      } else {
        await this.loadGlobalBibFile(true);
      }
    } finally {
      this.loading = false;
      this.initPromise.resolve();
    }
  }

  setFuse(data: PartialCSLEntry[] = []) {
    if (!this.fuse) {
      this.fuse = new Fuse(data, fuseSettings);
    } else {
      this.fuse.setCollection(data);
    }
  }

  updateFuse(data: Map<string, PartialCSLEntry>) {
    if (!this.fuse) return;

    this.fuse.remove((doc) => {
      return data.has(doc.id);
    });

    for (const doc of data.values()) {
      this.fuse.add(doc);
    }
  }

  private async createEngine(
    entries: Map<string, PartialCSLEntry>,
    scoped?: ScopedSettings
  ) {
    const settings = this.plugin.settings;
    const style = scoped?.style || settings.cslStylePath || settings.cslStyleURL || defaultStyle;
    const explicitPath = scoped?.style
      ? (/^https?:\/\//i.test(style) ? undefined : style)
      : settings.cslStylePath;
    const lang = normalizeLocales([scoped?.lang || settings.cslLang || 'en-US'])[0] || 'en-US';
    await this.getLangAndStyle(lang, { id: style, explicitPath });
    if (!this.plugin) return;
    return this.buildEngine(lang, this.langCache, style, this.styleCache, entries);
  }

  private async loadLibrary(bibliography: string): Promise<FileCache['source']> {
    const bibPath = getBibPath(bibliography, getVaultRoot);
    for (const { source } of this.fileCache.values()) {
      if (source.bibPath === bibPath) return source;
    }
    const pending = this.pendingLibraries.get(bibPath);
    if (pending) return pending;

    // Share the read and search index. CSL engines depend on the note's style.
    const load = bibToCSL(bibPath, this.plugin.settings.pathToPandoc).then((bib) => ({
      bibPath,
      bibCache: new Map(bib.map((entry) => [entry.id, entry])),
      fuse: new Fuse(bib, fuseSettings),
    }));
    this.pendingLibraries.set(bibPath, load);
    try {
      return await load;
    } finally {
      if (this.pendingLibraries.get(bibPath) === load) this.pendingLibraries.delete(bibPath);
    }
  }

  releaseSuggestions() {
    this.suggestion = undefined;
  }

  async getSuggestionIndex(file: TFile) {
    if (!this.plugin) return;
    const bibliography = noteBibliography(file);
    if (!bibliography) {
      this.releaseSuggestions();
      return this.fuse;
    }
    // Keep at most one transient index until the completion menu closes.
    // A note with no citations yet has no rendered document cache.
    if (this.suggestion?.note !== file.path || this.suggestion.bibliography !== bibliography) {
      const source = this.loadLibrary(getScopedSettings(file).bibliography);
      this.suggestion = { note: file.path, bibliography, source };
    }
    const current = this.suggestion;
    try {
      const source = await current.source;
      if (this.suggestion === current) return source.fuse;
    } catch (error) {
      if (this.suggestion === current) this.releaseSuggestions();
      throw error;
    }
  }

  async loadScopedEngine(settings: ScopedSettings): Promise<FileCache['source']> {
    if (!settings) return this;
    const { bibPath, bibCache, fuse } = settings.bibliography
      ? await this.loadLibrary(settings.bibliography)
      : { bibPath: undefined, bibCache: this.bibCache, fuse: this.fuse };
    if (!this.plugin) return;
    const engine = await this.createEngine(bibCache, settings);
    return { bibCache, fuse, engine, bibPath };
  }

  async loadGlobalBibFile(fromCache?: boolean) {
    const { settings } = this.plugin;
    if (!settings.pathToBibliography) return;

    if (!fromCache || !this.fuse) {
      const bibPath = getBibPath(settings.pathToBibliography, getVaultRoot);
      const bib = await bibToCSL(bibPath, settings.pathToPandoc);
      if (!this.plugin) return;
      this.bibCache = new Map(bib.map((entry) => [entry.id, entry]));
      this.globalBibPath = bibPath;
      this.watchBibliography(bibPath);
      this.setFuse(bib);
    }

    this.engine = await this.createEngine(this.bibCache);
  }

  async loadGlobalZBib(fromCache?: boolean) {
    const { settings, cacheDir } = this.plugin;
    if (!settings.zoteroGroups?.length) return;

    const bib: PartialCSLEntry[] = [];
    let downloaded = false;
    for (const group of settings.zoteroGroups) {
      const started = Date.now();
      try {
        const list = await getZBib(
          settings.zoteroPort,
          cacheDir,
          group.id,
          fromCache,
          () => {
            // Reading an offline copy must not advance the sync cursor.
            group.lastUpdate = started;
            downloaded = true;
          }
        );
        if (list?.length) bib.push(...list);
      } catch (error) {
        console.error('Error fetching bibliography from Zotero', error);
      }
      if (!this.plugin) return;
    }

    if (downloaded) await this.plugin.saveSettings();
    if (!this.plugin) return;
    this.bibCache = new Map(bib.map((entry) => [entry.id, entry]));
    this.setFuse(bib);
    this.engine = await this.createEngine(this.bibCache);
  }

  async refreshGlobalZBib(refreshView = true) {
    if (!this.plugin || (this.loading && refreshView)) return;
    const { settings, cacheDir } = this.plugin;
    if (!settings.pullFromZotero || !settings.zoteroGroups?.length) return;

    const generation = this.initPromise;
    const modifiedEntries = new Map<string, PartialCSLEntry>();
    for (const group of settings.zoteroGroups) {
      const started = Date.now();
      try {
        const res = await refreshZBib(
          settings.zoteroPort,
          cacheDir,
          group.id,
          group.lastUpdate ?? 0
        );
        if (!this.plugin || generation !== this.initPromise) return;
        if (!res?.modified.size) continue;
        group.lastUpdate = started;
        for (const [key, entry] of res.modified) {
          modifiedEntries.set(key, entry);
        }
      } catch (error) {
        console.error('Error fetching bibliography from Zotero', error);
      }
    }

    if (!modifiedEntries.size || !this.plugin || generation !== this.initPromise) return;
    for (const [key, entry] of modifiedEntries) {
      this.bibCache.set(key, entry);
      this.zCitekeyToLinks.delete(key);
      this.zCitekeyToPDFLinks.delete(key);
    }
    this.updateFuse(modifiedEntries);
    this.clearDocuments();
    await this.plugin.saveSettings();
    if (refreshView) await this.plugin?.processReferences();
  }

  buildEngine(
    lang: string,
    langCache: Map<string, string>,
    style: string,
    styleCache: Map<string, string>,
    bibCache: Map<string, PartialCSLEntry>
  ) {
    const styleXML = styleCache.get(style);
    if (!styleXML) {
      throw new Error(
        'attempting to build citproc engine with empty CSL style'
      );
    }
    if (!langCache.get(lang)) {
      throw new Error(
        'attempting to build citproc engine with empty CSL locale'
      );
    }
    const engine = new CSL.Engine(
      {
        retrieveLocale: (id: string) => {
          return langCache.get(id);
        },
        retrieveItem: (id: string) => {
          return bibCache.get(id);
        },
      },
      styleXML,
      lang
    );
    engine.opt.development_extensions.wrap_url_and_doi = true;
    return engine;
  }

  async getLangAndStyle(
    lang: string,
    style: { id: string; explicitPath?: string }
  ) {
    if (!this.styleCache.has(style.id)) await this.loadStyles([style]);
    const xml = this.styleCache.get(style.id);
    if (this.plugin) await this.loadLangs(extractRawLocales(xml, lang));
  }

  async loadLangs(langs: string[]) {
    for (const lang of langs) {
      if (!this.plugin) return;
      if (!lang) continue;
      if (!this.langCache.has(lang)) {
        await getCSLLocale(this.langCache, this.plugin.cacheDir, lang);
      }
    }
  }

  async loadStyles(styles: { id?: string; explicitPath?: string }[]) {
    const res: string[] = [];
    for (const style of styles) {
      if (!this.plugin) return res;
      if (!style.id && !style.explicitPath) continue;
      if (!this.styleCache.has(style.explicitPath ?? style.id)) {
        res.push(
          await getCSLStyle(
            this.styleCache,
            this.plugin.cacheDir,
            style.id,
            style.explicitPath
          )
        );
      }
    }
    return res;
  }

  getNoteForNoteIndex(file: TFile, index: string) {
    if (!this.fileCache.has(file)) {
      return null;
    }

    const cache = this.fileCache.get(file);
    const noteIndex = parseInt(index);

    const cite = cache.citations.find((c) => c.noteIndex === noteIndex);

    if (!cite?.note) {
      return null;
    }

    const doc = new DOMParser().parseFromString(cite.note, 'text/html');
    return Array.from(doc.body.childNodes);
  }

  getBibForCiteKey(file: TFile, key: string) {
    if (!this.fileCache.has(file)) {
      return null;
    }

    const cache = this.fileCache.get(file);
    if (!cache.keys.has(key)) {
      return null;
    }

    const html = cache.citeBibMap.get(key);
    if (!html) {
      return null;
    }

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const el = doc.body.firstElementChild as HTMLElement;
    if (el) {
      el.dataset.citekey = key;
      return this.prepBibHTML(el, file, cache.settings, true);
    }
    return el;
  }

  async getReferenceList(
    file: TFile,
    content: string,
    settings = getScopedSettings(file)
  ): Promise<HTMLElement | null> {
    if (!this.plugin) return null;
    await this.plugin.initPromise.promise;
    do {
      await this.initPromise.promise;
    } while (this.plugin && this.loading);
    if (!this.plugin) return null;

    const request = Symbol();
    this.requests.set(file, request);
    const isCurrent = () => this.plugin && this.requests.get(file) === request;
    const options = this.plugin.settings;
    const renderOptions = {
      live: options.renderCitations,
      reading: options.renderCitationsReadingMode,
      links: options.renderLinkCitations,
    };
    const segments = getMarkdownCitationSegments(content, !renderOptions.links);
    if (!segments.length) {
      this.clearDocument(file);
      return null;
    }

    const cached = this.fileCache.get(file);
    const reuseSource = cached && equal(cached.settings, settings);
    if (reuseSource && equal(cached.segments, segments)) {
      // Equal source offsets can still map to different positions in CodeMirror
      // if the text before a citation switched between LF and CRLF.
      const { editorCitations, citationLines } = indexCitations(content, cached.citations);
      const moved = !equal(cached.citationLines, citationLines) ||
        Array.from(editorCitations).some(([pos, cite]) => cached.editorCitations.get(pos) !== cite);
      if (moved || !equal(cached.renderOptions, renderOptions)) {
        cached.editorCitations = editorCitations;
        cached.citationLines = citationLines;
        cached.renderOptions = renderOptions;
        this.dispatchResult(file, cached);
      }
      return cached.bib;
    }

    const source = reuseSource ? cached.source : await this.loadScopedEngine(settings);
    if (!isCurrent() || !source) return null;
    const groups = segments.map((parts) => getCitations(parts));
    const keys = new Set<string>();
    const unresolvedKeys = new Set<string>();
    const resolvedKeys = new Set<string>();
    for (const group of groups) {
      for (const { id } of group.citations) {
        keys.add(id);
        if (source.bibCache.has(id)) resolvedKeys.add(id);
        else unresolvedKeys.add(id);
      }
    }

    const filtered = groups.filter((group) =>
      group.citations.every(({ id }) => resolvedKeys.has(id))
    );
    // Adding ordinary text before citations only changes their offsets.
    // Keep the formatted text and bibliography, but remap the editor index.
    if (reuseSource && filtered.length === cached.citations.length &&
        filtered.every((group, i) => equal(group.citations, cached.citations[i].citations))) {
      const citations = filtered.map((group, i) => ({ ...cached.citations[i], ...group }));
      const result = {
        ...cached, keys, resolvedKeys, unresolvedKeys, citations, segments, renderOptions,
        ...indexCitations(content, citations),
      };
      this.fileCache.set(file, result);
      this.dispatchResult(file, result);
      return result.bib;
    }

    const citations = source.engine && filtered.length ? cite(source.engine, filtered) : [];
    const bibliography = citations.length && source.engine.makeBibliography();
    const citeBibMap = new Map<string, string>();
    let bib: HTMLElement = null;
    if (bibliography?.[1]?.length) {
      const [metadata, entries] = bibliography;
      const html = metadata.bibstart + entries.join('') + metadata.bibend;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      bib = doc.body.firstElementChild as HTMLElement;
      const elements = doc.querySelectorAll<HTMLElement>('.csl-entry');
      metadata.entry_ids?.forEach((ids: string[], i: number) => {
        if (!ids?.length || !elements[i]) return;
        elements[i].dataset.citekey = ids[0];
        for (const id of ids) citeBibMap.set(id, entries[i]);
      });
      if (options.pullFromZotero && !settings?.bibliography) {
        await this.getZLinksForKeys(resolvedKeys);
        if (!isCurrent()) return null;
      }
      if (bib) bib = this.prepBibHTML(bib, file, settings);
    }

    // Some note styles produce citations without a bibliography.
    const result: FileCache = {
      keys, resolvedKeys, unresolvedKeys, bib, citations,
      ...indexCitations(content, citations),
      segments, renderOptions, citeBibMap, settings, source,
    };
    this.fileCache.set(file, result);
    this.watchBibliography(source.bibPath);
    this.dispatchResult(file, result);
    return bib;
  }

  async getZLinksForKeys(citekeys: Set<string>) {
    const generation = this.initPromise;
    const queries: Record<number, string[]> = {};

    citekeys.forEach((key) => {
      if (!this.zCitekeyToLinks.has(key)) {
        if (!this.bibCache.has(key)) return;
        const item = this.bibCache.get(key);
        const id = item.groupID;
        if (id === undefined) return;
        if (!queries[id]) {
          queries[id] = [];
        }
        queries[id].push(key);
      }
    });

    for (const id of Object.keys(queries)) {
      if (!this.plugin || generation !== this.initPromise) return;
      const groupId = Number(id);
      try {
        const items = await getItemJSONFromCiteKeys(
          this.plugin.settings.zoteroPort,
          queries[groupId],
          groupId
        );
        if (!this.plugin || generation !== this.initPromise) return;
        if (items?.length) {
          for (const item of items) {
            const key = item.citekey || item.citationKey;
            const link = item.select;
            if (key && link) {
              this.zCitekeyToLinks.set(key, link);
              if (item.attachments?.length) {
                const attLinks: string[] = [];
                for (const att of item.attachments) {
                  if (/\.pdf$/i.test(att.path)) {
                    attLinks.push(att.path);
                  }
                }
                if (attLinks.length) {
                  this.zCitekeyToPDFLinks.set(key, attLinks);
                }
              }
            }
          }
        }
      } catch {
        //
      }
    }
  }

  prepBibHTML(parsed: HTMLElement, file: TFile, settings: ScopedSettings, inTooltip = false) {
    const useZotero = this.plugin.settings.pullFromZotero && !settings?.bibliography;
    if (this.plugin.settings.hideLinks) {
      parsed?.findAll('a').forEach((l) => {
        l.setAttribute('aria-label', l.innerText);
      });
    }

    if (parsed?.hasClass('csl-entry')) {
      const entry = parsed;
      parsed = createDiv();
      parsed.append(entry);
    }

    parsed?.findAll('.csl-entry').forEach((e) => {
      if (!inTooltip) {
        e.setAttribute('aria-label', t('Click to copy'));
        e.onClickEvent(() => copyElToClipboard(e));
      }

      const div = createDiv({ cls: 'csl-entry-wrapper' });
      e.parentElement.insertBefore(div, e);
      div.append(e);

      if (e.dataset.citekey) {
        const zLink = useZotero && this.zCitekeyToLinks.get(e.dataset.citekey);
        const zPDFLinks = useZotero && this.zCitekeyToPDFLinks.get(e.dataset.citekey);
        let linkText = '@' + e.dataset.citekey;
        let linkDest = app.metadataCache.getFirstLinkpathDest(
          linkText,
          file.path
        );
        if (!linkDest) {
          linkText = e.dataset.citekey;
          linkDest = app.metadataCache.getFirstLinkpathDest(
            linkText,
            file.path
          );
        }

        if (!linkDest && !zLink && !zPDFLinks) return;

        div.createDiv({ cls: 'pwc-entry-btns' }, (div) => {
          if (linkDest) {
            div.createDiv('clickable-icon', (div) => {
              setIcon(div, 'sticky-note');
              div.setAttr('aria-label', t('Open literature note'));
              div.onClickEvent((e) => {
                const newPane = Keymap.isModEvent(e);
                app.workspace.openLinkText(linkText, file.path, newPane);
              });
            });
          }
          if (zLink) {
            div.createDiv('clickable-icon', (div) => {
              setIcon(div, 'lucide-external-link');
              div.setAttr('aria-label', t('Open in Zotero'));
              div.onClickEvent(() => {
                activeWindow.open(zLink, '_blank');
              });
            });
          }
          if (zPDFLinks) {
            zPDFLinks.forEach((link) => {
              div.createDiv('clickable-icon', (div) => {
                setIcon(div, 'lucide-file-text');
                div.setAttr('aria-label', path.parse(link).base);
                div.onClickEvent(() => {
                  activeWindow.open(`file://${encodeURI(link)}`, '_blank');
                });
              });
            });
          }
        });
      }
    });

    return parsed;
  }

  dispatchResult(file: TFile, result: FileCache | null) {
    app.workspace.getLeavesOfType('markdown').forEach((l) => {
      const view = l.view as MarkdownView;
      if (view.file === file) {
        if (view.getMode() === 'preview') view.previewMode.rerender(true);
        const cm = (view.editor as { cm?: EditorView })?.cm;
        cm?.dispatch({ effects: setCiteKeyCache.of(result) });
      }
    });
  }

  getCacheForPath(filePath: string) {
    const file = app.vault.getAbstractFileByPath(filePath);
    if (file && file instanceof TFile && this.fileCache.has(file)) {
      const cache = this.fileCache.get(file);
      return cache;
    }

    return null;
  }

  getResolution(filePath: string, key: string) {
    const file = app.vault.getAbstractFileByPath(filePath);
    if (file && file instanceof TFile && this.fileCache.has(file)) {
      const cache = this.fileCache.get(file);
      return {
        isResolved: cache.resolvedKeys.has(key),
        isUnresolved: cache.unresolvedKeys.has(key),
      };
    }

    return {
      isResolved: false,
      isUnresolved: false,
    };
  }

  getCitationsForSection(filePath: string, lineStart: number, lineEnd: number) {
    const cache = this.getCacheForPath(filePath);
    return cache ? citationsForSection(cache, lineStart, lineEnd) : [];
  }
}
