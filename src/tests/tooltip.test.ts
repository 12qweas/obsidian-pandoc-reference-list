import { TFile } from 'obsidian';
import type ReferenceList from '../main';
import { TooltipManager } from '../tooltip';

jest.mock('obsidian', () => ({ TFile: class {} }), { virtual: true });

function setup() {
  const file = new TFile();
  const lookup = jest.fn((): unknown => file);
  const bib = jest.fn((_: TFile, key: string) => {
    const item = document.createElement('div');
    item.innerHTML = '<a><i>' + key + '</i></a>';
    return item;
  });
  const note = jest.fn((_: TFile, id: string) => [document.createTextNode('Note ' + id)]);
  const settings = { showCitekeyTooltips: true, tooltipDelay: 100, hideLinks: true };
  let unload: () => void;
  const manager = new TooltipManager({
    settings, app: { vault: { getAbstractFileByPath: lookup } },
    bibManager: { getBibForCiteKey: bib, getNoteForNoteIndex: note },
    register: (fn: () => void) => { unload = fn; },
  } as unknown as ReferenceList);

  const anchor = document.createElement('span');
  anchor.dataset.citekey = 'smith';
  anchor.dataset.source = 'mock.md';
  anchor.innerHTML = '<sup>1</sup>';
  document.body.append(anchor);
  manager.bindPreviewTooltipHandler(anchor);
  return { manager, anchor, settings, lookup, bib, note, unload };
}

const hover = (el: Element, type = 'pointerover') =>
  el.dispatchEvent(new MouseEvent(type, { bubbles: true }));
const tooltip = () => document.querySelector('.pwc-tooltip');

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => {
  document.body.textContent = '';
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('preview follows nested targets and stays open when entering the popup', () => {
  const { anchor, unload } = setup();
  hover(anchor.firstElementChild);
  jest.advanceTimersByTime(99);
  expect(tooltip()).toBeNull();
  jest.advanceTimersByTime(1);
  expect(tooltip().textContent).toBe('smith');
  expect(tooltip().classList.contains('collapsed-links')).toBe(true);
  hover(anchor, 'pointerout');
  hover(tooltip(), 'pointerenter');
  jest.advanceTimersByTime(500);
  tooltip().dispatchEvent(new Event('scroll'));
  expect(tooltip()).toBeTruthy();
  hover(tooltip(), 'pointerleave');
  jest.advanceTimersByTime(150);
  expect(tooltip()).toBeNull();
  unload();
});

test('editor hovers distinguish notes with the same key and handle missing notes', () => {
  const { manager, anchor, note, unload } = setup();
  const other = anchor.cloneNode(true) as HTMLElement;
  anchor.dataset.noteIndex = '1';
  other.dataset.noteIndex = '2';
  document.body.append(other);
  const editor = manager.getEditorTooltipHandler();
  editor.pointerover({ target: anchor } as unknown as PointerEvent);
  jest.advanceTimersByTime(100);
  expect(tooltip().textContent).toBe('Note 1');
  editor.pointerover({ target: other.firstElementChild } as unknown as PointerEvent);
  jest.advanceTimersByTime(100);
  expect(tooltip().textContent).toBe('Note 2');
  note.mockReturnValueOnce(null);
  editor.pointerover({ target: anchor } as unknown as PointerEvent);
  jest.advanceTimersByTime(100);
  expect(tooltip().classList.contains('is-missing')).toBe(true);
  expect(tooltip().textContent).toContain('smith');
  unload();
});

test('disabled, detached and non-file targets never open a tooltip', () => {
  const { anchor, lookup, settings, unload } = setup();
  settings.showCitekeyTooltips = false;
  hover(anchor);
  jest.advanceTimersByTime(100);
  expect(lookup).not.toHaveBeenCalled();
  settings.showCitekeyTooltips = true;
  lookup.mockReturnValueOnce({});
  hover(anchor);
  jest.advanceTimersByTime(100);
  expect(tooltip()).toBeNull();
  hover(anchor);
  anchor.remove();
  jest.advanceTimersByTime(100);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(tooltip()).toBeNull();
  unload();
});

test('scroll and unload cancel pending previews and remove capture listeners', () => {
  const { anchor, bib, unload } = setup();
  const remove = jest.spyOn(window, 'removeEventListener');
  hover(anchor);
  document.body.dispatchEvent(new Event('scroll'));
  jest.advanceTimersByTime(100);
  expect(bib).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function), true);
  hover(anchor);
  unload();
  hover(anchor);
  jest.advanceTimersByTime(100);
  expect(tooltip()).toBeNull();
  expect(bib).not.toHaveBeenCalled();
});

test('groups render available entries and clicking a nested link dismisses the popup', () => {
  const { anchor, bib, unload } = setup();
  anchor.dataset.citekey = 'missing|smith|wang';
  bib.mockReturnValueOnce(null);
  hover(anchor);
  jest.advanceTimersByTime(100);
  expect(tooltip().textContent).toBe('smithwang');
  hover(tooltip().querySelector('i'), 'click');
  expect(tooltip()).toBeNull();
  unload();
});
