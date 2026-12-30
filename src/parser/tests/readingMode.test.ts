import type { MarkdownPostProcessorContext } from 'obsidian';
import type ReferenceList from '../../main';
import { processCiteKeys } from '../../markdownPostprocessor';
import { cite, CiteprocCite } from '../citeproc';
import { getCitationSegments, getCitations, RenderedCitation } from '../parser';

function setup(source: string, raw = false) {
  const citations: RenderedCitation[] = getCitationSegments(source)
    .map((parts) => getCitations(parts))
    .filter((group) => group.citations.every((c) => c.id === 'smith'))
    .map((group, i) => ({ ...group, val: '<i>Smith</i> ' + (i + 1), note: 'Note', noteIndex: i + 1 }));
  const settings = { renderLinkCitations: true, renderCitationsReadingMode: !raw };
  const bind = jest.fn();
  const plugin = {
    settings,
    bibManager: {
      getCacheForPath: () => ({
        citations, resolvedKeys: new Set(['smith']), unresolvedKeys: new Set(['missing']),
      }),
      getCitationsForSection: jest.fn(() => citations),
    },
    tooltipManager: { bindPreviewTooltipHandler: bind },
  };
  const el = document.createElement('div');
  el.textContent = source;
  const render = (print = false) => processCiteKeys(plugin as unknown as ReferenceList)(
    el, {
      sourcePath: 'example.md',
      getSectionInfo: () => print ? null : { text: source, lineStart: 1, lineEnd: 2 },
    } as unknown as MarkdownPostProcessorContext
  );
  return { el, render, settings, bind, plugin };
}

test('disabling formatting preserves each citation and its surrounding prose exactly once', () => {
  const text = 'Before [@smith] after. 另见 @smith [pp. 2-3]。';
  const { el, render, bind } = setup(text, true);
  render();
  render();
  expect(el.textContent).toBe(text);
  expect(bind).toHaveBeenCalledTimes(2);
  expect(el.querySelector('.pandoc-citation').textContent).toBe('[@smith]');
});

test('repeated citations consume the matching notes in document order', () => {
  const { el, render, plugin } = setup('[@smith] then [@smith].');
  el.innerHTML = '[@smith] then <em>[@smith]</em>.';
  render();
  expect(plugin.bibManager.getCitationsForSection).toHaveBeenCalledWith('example.md', 1, 2);
  expect(el.textContent).toBe('Smith 1 then Smith 2.');
  expect(el.querySelectorAll('i')).toHaveLength(2);
  expect(el.querySelector('em span').getAttribute('data-note-index')).toBe('2');
  expect(el.querySelector('span').getAttribute('data-source')).toBe('example.md');
});

test('note style keeps double-digit footnotes in source order, including repeated keys', () => {
  const source = Array(12).fill('[@smith]').join(' ');
  const { el, render, plugin } = setup(source);
  const groups = getCitationSegments(source).map((parts) => getCitations(parts));
  const engine = {
    opt: { xclass: 'note' },
    rebuildProcessorState: (items: CiteprocCite[]) => items.map(({ citationID, properties }) =>
      [citationID, properties.noteIndex, 'Note ' + properties.noteIndex]
    ),
  };
  const citations = cite(engine, groups);
  expect(citations).toHaveLength(12);
  citations.forEach((citation, i) => {
    expect(citation.from).toBe(i * 9);
    expect(citation.noteIndex).toBe(i + 1);
    expect(citation.note).toBe('Note ' + (i + 1));
    expect(citation.val).toBe('<sup>' + (i + 1) + '</sup>');
  });
  plugin.bibManager.getCitationsForSection.mockReturnValue(citations);
  render();
  expect(el.textContent).toBe('1 2 3 4 5 6 7 8 9 10 11 12');
});

test('unresolved keys retain whitespace and link labels never acquire synthetic brackets', () => {
  const { el, render, settings } = setup('[@missing](x) [@smith](y)', true);
  el.innerHTML = '<a href="x">@missing</a> <a href="y"><b>@smith</b></a>';
  settings.renderLinkCitations = false;
  render();
  expect(el.querySelector('span')).toBeNull();
  settings.renderLinkCitations = true;
  render();
  render();
  expect(el.textContent).toBe('@missing @smith');
  expect(el.querySelector('a .is-unresolved[data-citekey="missing"]')).toBeTruthy();
  expect(el.querySelector('b .is-resolved').textContent).toBe('@smith');
});

test('unresolved citations alone are still marked, and code, math and figure widgets are untouched', () => {
  const { el, render } = setup('[@missing]');
  el.innerHTML = '<pre><b>[@missing]</b></pre><code>[@missing]</code>' +
    '<span class="math">[@missing]</span><span class="pandoc-widget">[@missing]</span>' +
    'See [@missing].';
  const original = el.textContent;
  render();
  render();
  expect(el.textContent).toBe(original);
  expect(el.querySelectorAll('.pandoc-citation.is-unresolved')).toHaveLength(1);
});

test('only the full print view can fall back to a document without a section', () => {
  const { el, render } = setup('[@smith]');
  render(true);
  expect(el.textContent).toBe('[@smith]');
  el.classList.add('markdown-preview-view');
  render(true);
  expect(el.textContent).toBe('Smith 1');
});

test('figure and table references do not enter CSL, even in mixed groups', () => {
  const source = '@fig:x @tbl:a [@fig:x; @smith] [@smith; @tbl:a; @doe] @figure1 [@tblfoo]';
  const ids = getCitationSegments(source).flatMap((parts) => getCitations(parts).citations.map((c) => c.id));
  expect(ids).toEqual(['smith', 'smith', 'doe', 'figure1', 'tblfoo']);
  const { el, render } = setup('[@fig:x; @smith]');
  render();
  expect(el.textContent).toBe('[@fig:x; Smith 1]');
});

test('adjacent citations and trailing punctuation retain each key and its exact range', () => {
  const source = '@one @two. @three [@four] @five [see @six] @seven [link](x) @';
  const groups = getCitationSegments(source, true).map((parts) => getCitations(parts));
  expect(groups.map((g) => source.slice(g.from, g.to))).toEqual([
    '@one', '@two', '@three', '[@four]', '@five', '[see @six]', '@seven',
  ]);
  expect(groups[5].citations).toEqual([{ id: 'six', prefix: 'see' }]);
  expect(getCitationSegments('@')).toEqual([]);
});
