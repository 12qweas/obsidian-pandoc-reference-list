import { MarkdownPostProcessorContext, MarkdownView } from 'obsidian';
import type ReferenceList from '../../main';
import { FigureRenderer } from '../figurePostprocessor';

jest.mock('obsidian', () => ({ MarkdownView: class {} }), { virtual: true });

function pane() {
  return {
    view: Object.assign(Object.create(MarkdownView.prototype), {
      file: { path: 'note.md' },
      previewMode: { containerEl: document.createElement('div'), applyScroll: jest.fn() },
    }),
  };
}

function setup() {
  const panes = [pane(), pane()];
  const settings = {
    figurePrefix: '图', tablePrefix: '表', enableIntegrityCheck: true, enableClickToJump: true,
  };
  const renderer = new FigureRenderer({
    settings,
    app: { workspace: { getLeavesOfType: () => panes } },
  } as unknown as ReferenceList);
  function render(text: string, lineStart: number, lineEnd: number, html: string) {
    const el = document.createElement('div');
    el.innerHTML = html;
    const ctx: MarkdownPostProcessorContext = {
      docId: 'test',
      frontmatter: null,
      addChild: jest.fn(),
      sourcePath: 'note.md',
      getSectionInfo: () => lineStart < 0 ? null : { text, lineStart, lineEnd },
    };
    panes[1].view.previewMode.containerEl.append(el);
    renderer.process(el, ctx);
    return { el, ctx };
  }
  return { renderer, settings, panes, render };
}

test('uses the whole note for numbering and restricts replacements to the current section', () => {
  const { renderer, render } = setup();
  const source = [
    '![第一张](1.png){#fig:one}', '', '![地图](2.png){#fig:x}b', ': 结果 {#tbl:x}',
    '正文见（@fig:x）和 (@tbl:x)。',
  ].join('\r\n');
  const cached = renderer.getScan(source);
  const { el } = render(source, 2, 3, '<img>{#fig:x}b<br>: 结果 {#tbl:x}<br>{#fig:one}');
  expect(el.textContent).toBe('图2b 地图表1 结果{#fig:one}');
  expect(el.querySelector('img')).not.toBeNull();
  expect(el.querySelectorAll('.pandoc-error')).toHaveLength(0);
  const { el: refs, ctx } = render(source, 4, 4, '正文见（@fig:x）和 (@tbl:x)。');
  renderer.process(refs, ctx);
  expect(refs.textContent).toBe('正文见(图2b)和 (表1)。');
  expect(refs.querySelectorAll('.pandoc-ref')).toHaveLength(2);
  expect(renderer.getScan(source)).toBe(cached);
  expect(renderer.getScan(source + '!')).not.toBe(cached);
});

test('repeated definitions retain their own captions and jump to the first in the clicked pane', () => {
  const { panes, render } = setup();
  const source = 'start\n![A](1){#fig:k} ![B](2){#fig:k}a ![C](3){#fig:k}\n(@fig:k) (@tbl:k)';
  const { el } = render(source, 1, 2, '<img>{#fig:k} <img>{#fig:k}a <img>{#fig:k} (@fig:k) (@tbl:k)');
  expect(el.textContent).toBe('图1 A 图2a B 图3 C (图1) (表?)');
  expect(el.querySelectorAll('.pandoc-error')).toHaveLength(5);
  const jump = el.querySelector<HTMLElement>('[role=link]');
  expect(jump.tabIndex).toBe(0);
  jump.click();
  jump.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(panes[0].view.previewMode.applyScroll).not.toHaveBeenCalled();
  expect(panes[1].view.previewMode.applyScroll.mock.calls).toEqual([[1], [1]]);
  expect(el.querySelector('.pandoc-tbl').hasAttribute('role')).toBe(false);
});

test('preserves code, links, split titles and sections without source information', () => {
  const { render } = setup();
  const src = '{#fig:x}\n(@fig:x)\n: **Data** {#tbl:x}';
  const html = '<pre>(@fig:x)</pre><code>(@fig:x)</code><a>(@fig:x)</a>' +
    '<span class="math">(@fig:x)</span>(@fig:x)<p>: <strong>Data</strong> {#tbl:x}</p>';
  expect(render(src, -1, -1, html).el.innerHTML).toBe(html);
  const { el } = render(src, 1, 2, html);
  expect(el.querySelectorAll('.pandoc-widget')).toHaveLength(1);
  expect(el.querySelector('.pandoc-widget').parentElement).toBe(el);
  expect(el.querySelector('strong').textContent).toBe('Data');
});

test('respects changed prefixes, integrity and navigation flags for the same cached scan', () => {
  const { settings, render } = setup();
  const source = '{#fig:z}\n(@fig:z) (@tbl:y)';
  render(source, 0, 0, '{#fig:z}');
  settings.figurePrefix = 'Fig. ';
  settings.enableIntegrityCheck = settings.enableClickToJump = false;
  const { el } = render(source, 1, 1, '(@fig:z) (@tbl:y)');
  expect(el.textContent).toBe('(Fig. 1) (表?)');
  expect(el.querySelector('.pandoc-error, [role=link]')).toBeNull();
});
