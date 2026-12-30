import { execa } from 'execa';
import fs from 'fs';
import path from 'path';
import https from 'https';
import http, { RequestOptions } from 'http';
import { CSLList, PartialCSLEntry } from './types';

export const DEFAULT_ZOTERO_PORT = '23119';

// Use a single request lifecycle for remote CSL files and local Better BibTeX
// calls. A failed connection can emit an error before a response exists.
function requestText(target: string | RequestOptions, body?: string, timeout = 30000) {
  return new Promise<string>((resolve, reject) => {
    const req = typeof target === 'string' && /^https:\/\//i.test(target)
      ? https.request(target)
      : http.request(target);
    const timer = setTimeout(() => {
      reject(new Error('Request timed out'));
      req.destroy();
    }, timeout);
    function fail(error: Error) {
      clearTimeout(timer);
      reject(error);
    }
    req.on('error', fail);
    req.on('response', (response) => {
      response.on('error', fail);
      response.on('aborted', () => fail(new Error('Response interrupted')));
      if (response.statusCode < 200 || response.statusCode >= 300) {
        fail(new Error(`HTTP ${response.statusCode}`));
        response.resume();
        return;
      }
      let output = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => (output += chunk));
      response.on('end', () => {
        clearTimeout(timer);
        resolve(output);
      });
    });
    req.end(body);
  });
}

function zoteroRequest(port: string, path: string, body?: string, timeout?: number) {
  return requestText({
    host: '127.0.0.1', port, path,
    method: body ? 'POST' : 'GET',
    headers: body ? { ...defaultHeaders, 'Content-Length': Buffer.byteLength(body) } : undefined,
  }, body, timeout);
}

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function getBibPath(bibPath: string, getVaultRoot?: () => string) {
  if (!fs.existsSync(bibPath)) {
    const orig = bibPath;
    if (getVaultRoot) {
      bibPath = path.join(getVaultRoot(), bibPath);
      if (!fs.existsSync(bibPath)) {
        throw new Error(`bibToCSL: cannot access bibliography file '${bibPath}'.`);
      }
    } else {
      throw new Error(`bibToCSL: cannot access bibliography file '${orig}'.`);
    }
  }

  return bibPath;
}

export async function bibToCSL(
  bibPath: string,
  pathToPandoc: string,
  getVaultRoot?: () => string
): Promise<PartialCSLEntry[]> {
  bibPath = getBibPath(bibPath, getVaultRoot);

  const parsed = path.parse(bibPath);
  if (parsed.ext === '.json') {
    return new Promise((res, rej) => {
      fs.readFile(bibPath, (err, data) => {
        if (err) return rej(err);
        try {
          res(JSON.parse(data.toString()));
        } catch (e) {
          rej(e);
        }
      });
    });
  }

  if (!pathToPandoc) {
    throw new Error('bibToCSL: path to pandoc is required for non CSL files.');
  }

  if (!fs.existsSync(pathToPandoc)) {
    throw new Error(`bibToCSL: cannot access pandoc at '${pathToPandoc}'.`);
  }

  const args = [bibPath, '-t', 'csljson', '--quiet'];

  const res = await execa(pathToPandoc, args);

  if (res.stderr) {
    throw new Error(`bibToCSL: ${res.stderr}`);
  }

  return JSON.parse(res.stdout);
}

type CSLResource = 'style' | 'locale';

function isCSLResource(text: string, kind: CSLResource) {
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  return xml.documentElement?.localName === kind && !xml.getElementsByTagName('parsererror').length;
}

async function loadCSLResource(url: string, outpath: string, kind: CSLResource) {
  if (fs.existsSync(outpath)) {
    const cached = fs.readFileSync(outpath, 'utf8');
    if (isCSLResource(cached, kind)) return cached;
  }

  // Error pages can return HTTP 200 and include a nested HTML <style> element.
  const text = await requestText(url);
  if (!isCSLResource(text, kind)) throw new Error(`Invalid CSL ${kind}`);
  ensureDir(path.dirname(outpath));
  fs.writeFileSync(outpath, text);
  return text;
}

export async function getCSLLocale(
  localeCache: Map<string, string>,
  cacheDir: string,
  lang: string
) {
  if (localeCache.has(lang)) {
    return localeCache.get(lang);
  }

  const url = `https://raw.githubusercontent.com/citation-style-language/locales/master/locales-${lang}.xml`;
  const outpath = path.join(cacheDir, `locales-${lang}.xml`);

  const str = await loadCSLResource(url, outpath, 'locale');
  localeCache.set(lang, str);
  return str;
}

export async function getCSLStyle(
  styleCache: Map<string, string>,
  cacheDir: string,
  url: string,
  explicitPath?: string
) {
  if (explicitPath) {
    if (styleCache.has(explicitPath)) {
      return styleCache.get(explicitPath);
    }

    if (!fs.existsSync(explicitPath)) {
      throw new Error(
        `Error: retrieving citation style; Cannot find file '${explicitPath}'.`
      );
    }

    const styleData = fs.readFileSync(explicitPath).toString();
    styleCache.set(explicitPath, styleData);
    return styleData;
  }

  if (styleCache.has(url)) {
    return styleCache.get(url);
  }

  const fileFromURL = url.split('/').pop();
  const outpath = path.join(cacheDir, fileFromURL);

  const str = await loadCSLResource(url, outpath, 'style');
  styleCache.set(url, str);
  return str;
}

export const defaultHeaders = {
  'Content-Type': 'application/json',
  'User-Agent': 'obsidian/zotero',
  Accept: 'application/json',
  Connection: 'keep-alive',
};

async function zoteroRPC(port: string, method: string, params?: unknown[]) {
  if (!(await isZoteroRunning(port))) return null;
  const body = JSON.stringify({ jsonrpc: '2.0', method, params });
  const json = JSON.parse(await zoteroRequest(port, '/better-bibtex/json-rpc', body));
  if (json.error) throw new Error(json.error.message || 'Zotero RPC error');
  return json.result;
}

export async function getZUserGroups(
  port: string = DEFAULT_ZOTERO_PORT
): Promise<Array<{ id: number; name: string }>> {
  return zoteroRPC(port, 'user.groups');
}

function panNum(n: number) {
  if (n < 10) return `0${n}`;
  return n.toString();
}

function timestampToZDate(ts: number) {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${panNum(d.getUTCMonth() + 1)}-${panNum(
    d.getUTCDate()
  )} ${panNum(d.getUTCHours())}:${panNum(d.getUTCMinutes())}:${panNum(
    d.getUTCSeconds()
  )}`;
}

export async function getZModified(
  port: string = DEFAULT_ZOTERO_PORT,
  groupId: number,
  since: number
): Promise<CSLList> {
  return zoteroRPC(port, 'item.search', [
    [['dateModified', 'isAfter', timestampToZDate(since)]], groupId,
  ]);
}

function parseLibrary(text: string): CSLList {
  const items = JSON.parse(text);
  if (!Array.isArray(items) || !items.every((item) => item?.id != null)) {
    throw new Error('Invalid Zotero library');
  }
  return items;
}

function applyGroupID(list: CSLList, groupId: number) {
  return list.map((item) => {
    item.groupID = groupId;
    return item;
  });
}

export async function getZBib(
  port: string = DEFAULT_ZOTERO_PORT,
  cacheDir: string,
  groupId: number,
  loadCached?: boolean,
  onDownloaded?: () => void
) {
  const cached = path.join(cacheDir, `zotero-library-${groupId}.json`);
  const readCache = async () => {
    if (!fs.existsSync(cached)) return null;
    const list = parseLibrary(await fs.promises.readFile(cached, 'utf8'));
    return applyGroupID(list, groupId);
  };

  if (loadCached) {
    try {
      const existing = await readCache();
      if (existing) return existing;
    } catch (error) {
      console.warn('Cannot read cached Zotero library', error);
    }
  }
  if (!(await isZoteroRunning(port))) return loadCached ? null : readCache();

  let text: string;
  let list: CSLList;
  try {
    text = await zoteroRequest(
      port, `/better-bibtex/export/library?/${groupId}/library.json`, undefined, 120000
    );
    list = parseLibrary(text);
  } catch (error) {
    const existing = await readCache();
    if (!existing) throw error;
    console.warn('Using cached Zotero library after failed download', error);
    return existing;
  }

  ensureDir(cacheDir);
  await fs.promises.writeFile(cached, text);
  onDownloaded?.();
  return applyGroupID(list, groupId);
}

export async function refreshZBib(
  port: string = DEFAULT_ZOTERO_PORT,
  cacheDir: string,
  groupId: number,
  since: number
) {
  const cached = path.join(cacheDir, `zotero-library-${groupId}.json`);
  if (!fs.existsSync(cached)) {
    return null;
  }

  const mList = await getZModified(port, groupId, since);

  if (!Array.isArray(mList) || !mList.length) {
    return null;
  }

  const modified: Map<string, PartialCSLEntry> = new Map();
  const newKeys: Set<string> = new Set();

  for (const mod of mList) {
    mod.id = (mod as any).citekey || (mod as any)['citation-key'];
    if (!mod.id) continue;
    modified.set(mod.id, mod);
    newKeys.add(mod.id);
  }

  if (!modified.size) return null;
  const list = parseLibrary(await fs.promises.readFile(cached, 'utf8'));

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (modified.has(item.id)) {
      newKeys.delete(item.id);
      list[i] = modified.get(item.id);
    }
  }

  for (const key of newKeys) {
    list.push(modified.get(key));
  }

  await fs.promises.writeFile(cached, JSON.stringify(list));

  return {
    list: applyGroupID(list, groupId),
    modified,
  };
}

export async function isZoteroRunning(port: string = DEFAULT_ZOTERO_PORT) {
  try {
    const result = await zoteroRequest(port, '/better-bibtex/cayw?probe=true', undefined, 500);
    return result === 'ready';
  } catch {
    return false;
  }
}

export async function getItemJSONFromCiteKeys(
  port: string = DEFAULT_ZOTERO_PORT,
  citeKeys: string[],
  libraryID: number
) {
  try {
    const result = await zoteroRPC(port, 'item.export', [
      citeKeys, '36a3b0b5-bad0-4a04-b79b-441c7cef77db', libraryID,
    ]);
    if (!result) return null;
    return JSON.parse(Array.isArray(result) ? result[2] : result).items;
  } catch (error) {
    console.error(error);
    return null;
  }
}
