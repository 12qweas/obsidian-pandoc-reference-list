import { citationsForSection, findEditorCitation, indexCitations } from '../citationIndex';
import { getCitationSegments, getCitations, getMarkdownCitationSegments } from '../parser';

function render(content: string, ignoreLinks = false) {
  const citations = getMarkdownCitationSegments(content, ignoreLinks).map((parts, i) => ({
    ...getCitations(parts), val: 'Smith', noteIndex: i + 1,
  }));
  return { citations, ...indexCitations(content, citations) };
}

describe('Markdown citation positions', () => {
  test.each(['\n', '\r\n', '\r'])('preserves UTF-16 offsets through excluded blocks (%j)', (eol) => {
    const lines = [
      '\uFEFF---', 'authors: "[@yaml]"', '...  ',
      '\x60\x60\x60\x60md', '[@example]', '\x60\x60\x60', '[@stillCode]', '\x60\x60\x60\x60',
      '  ~~~text', '[@example]', '~~~~',
      '📌 \x60[@inline]\x60 参考 [@王2025] 和 \x60\x60a \x60 [@nested]\x60\x60 [@smith, p. 9]',
      '\\[@escaped] \\@skipped (@fig:plot) @tbl:table',
      '结语 [@last]',
    ];
    const text = lines.join(eol);
    const { citations, citationLines, editorCitations } = render(text);
    const slices = ['[@王2025]', '[@smith, p. 9]', '[@last]'];
    expect(citations.map((c) => text.slice(c.from, c.to))).toEqual(slices);
    expect(citationLines).toEqual([11, 11, 13]);
    expect(Array.from(editorCitations.keys())).toEqual(slices.map((s) => lines.join('\n').indexOf(s)));
    for (const { data } of citations) {
      for (const part of data) expect(text.slice(part.from, part.to)).toBe(part.val);
    }
  });

  test('a leading horizontal rule and an unmatched backtick leave body citations intact', () => {
    const { citations } = render('---\n[@body]\n\x60 example [@another]\n~~~\n[@code]');
    expect(citations.map((c) => c.citations[0].id)).toEqual(['body', 'another']);
  });

  test('honors the link setting for both Markdown and wiki links', () => {
    const text = '[@one](dest) [[@two]] [@plain]';
    const keys = (ignore: boolean) => render(text, ignore).citations.map((c) => c.citations[0].id);
    expect(keys(false)).toEqual(['one', 'two', 'plain']);
    expect(keys(true)).toEqual(['plain']);
  });

  test('identical footnotes have distinct locations, including in a partial editor viewport', () => {
    const text = '📌\r\n[@smith] [@smith]\r\n\r\n[@smith]';
    const index = render(text);
    const visible = '[@smith] [@smith]';
    const [first, second] = getCitationSegments(visible);
    const start = '📌\n'.length;
    expect(findEditorCitation(index.editorCitations, first, start)?.noteIndex).toBe(1);
    expect(findEditorCitation(index.editorCitations, second, start)?.noteIndex).toBe(2);
    expect(findEditorCitation(index.editorCitations, first, start + visible.length + 2)?.noteIndex).toBe(3);
    expect(citationsForSection(index, 0, 0)).toEqual([]);
    expect(citationsForSection(index, 1, 1)).toEqual(index.citations.slice(0, 2));
    expect(citationsForSection(index, 2, 2)).toEqual([]);
    expect(citationsForSection(index, 2, 3)).toEqual(index.citations.slice(2));
    expect(citationsForSection(index, 1, 3)).toEqual(index.citations);
    expect(citationsForSection(index, 4, 7)).toEqual([]);
  });

  test('rejects stale keys and locators while waiting for metadata', () => {
    const { editorCitations } = render('[@smith, p. 9]');
    for (const text of ['[@other, p. 9]', '[@smith]', '[@smith, p. 1]']) {
      expect(findEditorCitation(editorCitations, getCitationSegments(text)[0], 0)).toBeUndefined();
    }
    expect(findEditorCitation(editorCitations, [], 0)).toBeUndefined();
    expect(findEditorCitation(undefined, getCitationSegments('[@smith]')[0], 0)).toBeUndefined();
  });
});
