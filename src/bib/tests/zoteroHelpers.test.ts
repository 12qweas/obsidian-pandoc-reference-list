import { EventEmitter } from 'events';
import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import {
  getCSLLocale, getCSLStyle, getItemJSONFromCiteKeys, getZBib, getZUserGroups,
  isZoteroRunning, refreshZBib,
} from '../helpers';

jest.mock('fs', () => ({
  existsSync: jest.fn(), mkdirSync: jest.fn(), readFileSync: jest.fn(), writeFileSync: jest.fn(),
  promises: { readFile: jest.fn(), writeFile: jest.fn() },
}));
jest.mock('execa', () => ({ execa: jest.fn() }));
jest.mock('http', () => ({ request: jest.fn() }));
jest.mock('https', () => ({ request: jest.fn() }));

const cache = path.join('cache', 'zotero-library-5.json');
const port = '12345';
const cached = [{ id: 'old', title: '旧标题' }];

// Queue a response without opening any sockets or touching a real cache.
function reply(body: string | Error, status = 200, transport: typeof http | typeof https = http, event = 'end') {
  const req = Object.assign(new EventEmitter(), { end: jest.fn(), destroy: jest.fn() });
  const res = Object.assign(new EventEmitter(), {
    statusCode: status, setEncoding: jest.fn(), resume: jest.fn(),
  });
  (transport.request as jest.Mock).mockReturnValueOnce(req);
  req.end.mockImplementation(() => {
    if (body instanceof Error) return req.emit('error', body);
    if (event === 'timeout') return;
    req.emit('response', res);
    res.emit('data', body.slice(0, 2));
    res.emit('data', body.slice(2));
    res.emit(event, new Error('read failed'));
  });
  return { req, res };
}

beforeEach(() => {
  jest.useFakeTimers();
  (fs.existsSync as jest.Mock).mockImplementation((file) => file === cache);
  (fs.promises.readFile as jest.Mock).mockResolvedValue(JSON.stringify(cached));
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  expect(jest.getTimerCount()).toBe(0);
  jest.restoreAllMocks();
  jest.resetAllMocks();
  jest.useRealTimers();
});

test('startup reads a valid cached library without a probe or a sync timestamp change', async () => {
  const downloaded = jest.fn();
  expect(await getZBib(port, 'cache', 5, true, downloaded)).toEqual([{ ...cached[0], groupID: 5 }]);
  expect(http.request).not.toHaveBeenCalled();
  expect(downloaded).not.toHaveBeenCalled();
  expect(fs.promises.writeFile).not.toHaveBeenCalled();
});

test('a failed connection falls back to disk and a missing cache stays empty', async () => {
  reply(new Error('offline'));
  expect(await getZBib(port, 'cache', 5)).toEqual([{ ...cached[0], groupID: 5 }]);
  (fs.existsSync as jest.Mock).mockReturnValue(false);
  reply('not ready');
  expect(await getZBib(port, 'cache', 5)).toBeNull();
  expect(fs.promises.writeFile).not.toHaveBeenCalled();
});

test('a stalled probe is destroyed after the deadline', async () => {
  const { req } = reply('', 200, http, 'timeout');
  const result = isZoteroRunning(port);
  jest.advanceTimersByTime(500);
  expect(await result).toBe(false);
  expect(req.destroy).toHaveBeenCalledTimes(1);
});

test.each([
  ['not JSON', 200, 'end'],
  ['[{}]', 200, 'end'],
  ['{}', 200, 'end'],
  ['[]', 503, 'end'],
  ['[]', 200, 'aborted'],
  ['[]', 200, 'error'],
] as const)('a failed download (%s, %i, %s) preserves the offline copy', async (text, status, event) => {
  reply('ready');
  const { res } = reply(text, status, http, event);
  const downloaded = jest.fn();
  expect(await getZBib(port, 'cache', 5, false, downloaded)).toEqual([{ ...cached[0], groupID: 5 }]);
  if (status === 503) expect(res.resume).toHaveBeenCalledTimes(1);
  expect(fs.promises.writeFile).not.toHaveBeenCalled();
  expect(downloaded).not.toHaveBeenCalled();
});

test('a fresh export repairs a corrupt cache and commits the sync timestamp after writing', async () => {
  (fs.promises.readFile as jest.Mock).mockResolvedValue('truncated');
  reply('ready');
  const text = JSON.stringify([{ id: 'new', title: '新标题' }]);
  reply(text);
  const downloaded = jest.fn();
  const result = await getZBib(port, 'cache', 5, true, downloaded);
  expect(result).toEqual([{ id: 'new', title: '新标题', groupID: 5 }]);
  expect(http.request).toHaveBeenLastCalledWith(expect.objectContaining({
    host: '127.0.0.1', port, method: 'GET', path: '/better-bibtex/export/library?/5/library.json',
  }));
  expect(fs.promises.writeFile).toHaveBeenCalledWith(cache, text);
  expect(downloaded).toHaveBeenCalledTimes(1);
  expect((fs.promises.writeFile as jest.Mock).mock.invocationCallOrder[0])
    .toBeLessThan(downloaded.mock.invocationCallOrder[0]);
});

test('a failed cache write never advances the sync timestamp', async () => {
  reply('ready');
  reply('[]');
  (fs.promises.writeFile as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
  const downloaded = jest.fn();
  await expect(getZBib(port, 'cache', 5, false, downloaded)).rejects.toThrow('disk full');
  expect(downloaded).not.toHaveBeenCalled();
});

test('incremental search merges both citation key formats and skips items without keys', async () => {
  reply('ready');
  const { req } = reply(JSON.stringify({ result: [
    { citekey: 'old', title: '修订' }, { 'citation-key': 'new', title: '新增' }, { title: '忽略' },
  ] }));
  const result = await refreshZBib(port, 'cache', 5, Date.UTC(2025, 0, 2, 3, 4, 5));
  expect(JSON.parse(req.end.mock.calls[0][0])).toEqual({
    jsonrpc: '2.0', method: 'item.search',
    params: [[['dateModified', 'isAfter', '2025-01-02 03:04:05']], 5],
  });
  expect(result.list.map(({ id, title, groupID }) => [id, title, groupID]))
    .toEqual([['old', '修订', 5], ['new', '新增', 5]]);
  expect([...result.modified.keys()]).toEqual(['old', 'new']);
  expect(fs.promises.writeFile).toHaveBeenCalledTimes(1);
});

test('an empty update and a missing cache do not rewrite the library', async () => {
  reply('ready');
  reply('{"result":[]}');
  expect(await refreshZBib(port, 'cache', 5, 0)).toBeNull();
  (fs.existsSync as jest.Mock).mockReturnValue(false);
  expect(await refreshZBib(port, 'cache', 5, 0)).toBeNull();
  expect(http.request).toHaveBeenCalledTimes(2);
  expect(fs.promises.writeFile).not.toHaveBeenCalled();
});

test('group RPC errors propagate, and offline lookup returns null', async () => {
  reply('ready');
  reply('{"error":{"message":"try again"}}');
  await expect(getZUserGroups(port)).rejects.toThrow('try again');
  reply('busy');
  expect(await getZUserGroups(port)).toBeNull();
});

test('export handles Unicode request lengths and the Better BibTeX array response', async () => {
  reply('ready');
  const items = [{ citekey: '中文' }];
  const { req } = reply(JSON.stringify({ result: [200, {}, JSON.stringify({ items })] }));
  expect(await getItemJSONFromCiteKeys(port, ['中文'], 5)).toEqual(items);
  const body = req.end.mock.calls[0][0];
  expect(JSON.parse(body).method).toBe('item.export');
  expect(http.request).toHaveBeenLastCalledWith(expect.objectContaining({
    method: 'POST', path: '/better-bibtex/json-rpc',
    headers: expect.objectContaining({ 'Content-Length': Buffer.byteLength(body) }),
  }));
});

test('CSL downloads use the URL protocol, reuse memory and discard invalid responses', async () => {
  const styles = new Map<string, string>();
  const style = 'http://example.invalid/style.csl';
  reply('<style/>');
  expect(await getCSLStyle(styles, 'cache', style)).toBe('<style/>');
  expect(await getCSLStyle(styles, 'cache', style)).toBe('<style/>');
  expect(http.request).toHaveBeenCalledTimes(1);
  reply('not XML', 200, https);
  await expect(getCSLLocale(new Map(), 'cache', 'en-US')).rejects.toThrow('Invalid CSL locale');
  expect(https.request).toHaveBeenCalledTimes(1);
  expect(fs.writeFileSync).toHaveBeenCalledTimes(1);
});

test.each([
  '<html><head><style>body { color: red }</style></head></html>',
  '<style><info></style>',
  '<!-- <style/> --><locale/>',
])('invalid style responses leave memory and disk untouched (%s)', async (text) => {
  const styles = new Map<string, string>();
  reply(text, 200, https);
  await expect(getCSLStyle(styles, 'cache', 'https://example.invalid/style.csl'))
    .rejects.toThrow('Invalid CSL style');
  expect(styles.size).toBe(0);
  expect(fs.writeFileSync).not.toHaveBeenCalled();
});

test('reuse valid CSL XML offline and replace malformed disk cache only after a valid download', async () => {
  (fs.existsSync as jest.Mock).mockReturnValue(true);
  const xml = '<?xml version="1.0"?><locale xmlns="http://purl.org/net/xbiblio/csl" xml:lang="en-US"/>';
  (fs.readFileSync as jest.Mock).mockReturnValueOnce(xml).mockReturnValue('<locale>');
  expect(await getCSLLocale(new Map(), 'cache', 'en-US')).toBe(xml);
  expect(https.request).not.toHaveBeenCalled();
  const locales = new Map<string, string>();
  reply('<html><locale/></html>', 200, https);
  await expect(getCSLLocale(locales, 'cache', 'en-US')).rejects.toThrow('Invalid CSL locale');
  expect(fs.writeFileSync).not.toHaveBeenCalled();
  reply(xml, 200, https);
  expect(await getCSLLocale(locales, 'cache', 'en-US')).toBe(xml);
  expect(fs.writeFileSync).toHaveBeenCalledWith(path.join('cache', 'locales-en-US.xml'), xml);
  expect(locales.get('en-US')).toBe(xml);
});
