import {
  editorLineSource,
  formatPlacement,
  nextFigureId,
  scanEditor,
} from '../scanner';

const options = {
  figurePrefix: '图',
  tablePrefix: '表',
  enableIntegrityCheck: true,
  enableClickToJump: true,
};

function scan(...lines: string[]) {
  return scanEditor(
    editorLineSource({
      lineCount: () => lines.length,
      getLine: (i) => lines[i],
    })
  );
}

describe('figure and table indexing', () => {
  test('resolves the same ID independently for figures and tables', () => {
    const doc = scan(
      '![Map](m.png){#fig:sample width=14cm}',
      ': Results {#tbl:sample}',
      'See (@fig:sample a) and （@tbl:sample）. @fig:sample'
    );
    expect(doc.defs.get('fig:sample')).toMatchObject({ caption: 'Map', line: 0, usageCount: 2 });
    expect(doc.defs.get('tbl:sample')).toMatchObject({ caption: 'Results', line: 1, usageCount: 1 });
    const labels = doc.placements.map((p) => formatPlacement(p, doc, options));
    expect(labels.map((l) => l.text)).toEqual(['图1 Map', '表1 Results', '(图1a)', '(表1)']);
    expect(labels.map((l) => l.targetLine)).toEqual([null, null, 0, 1]);
  });

  test('keeps each definition on a shared line and flags duplicate IDs', () => {
    const doc = scan(
      '![A](a){#fig:a}a ![B](b){#fig:b}',
      '![C](c){#fig:a}',
      '(@fig:a) (@tbl:a)'
    );
    const labels = doc.placements.map((p) => formatPlacement(p, doc, options));
    expect(labels.map((l) => l.text)).toEqual(['图1a A', '图2 B', '图3 C', '(图1a)', '(表?)']);
    expect(labels.map((l) => l.issue)).toEqual(['duplicate', 'unused', 'duplicate', 'duplicate', 'missing']);
    expect(labels[3].targetLine).toBe(0);
    expect(doc.defs.size).toBe(2);
    expect(doc.definitions).toHaveLength(3);
    const disabled = { ...options, enableIntegrityCheck: false, enableClickToJump: false };
    for (const p of doc.placements) {
      expect(formatPlacement(p, doc, disabled)).toMatchObject({ issue: null, targetLine: null });
    }
  });

  test('ignores frontmatter, fences, escaped markers and inline code without shifting offsets', () => {
    const lines = [
      '---', 'example: "{#fig:yaml}"', '---',
      '````md', '{#fig:code}', '```', '(@tbl:x)', '````',
      '~~~', '{#tbl:x}', '~~~',
      '`{#fig:inline}` ``(@fig:x) `x` `` \\{#fig:escaped} \\@fig:x',
      '![A](a){#fig:x}', ': Data {#tbl:x}', '📌 `(@fig:x)` then (@tbl:x)',
    ];
    const doc = scan(...lines);
    expect(Array.from(doc.defs.keys())).toEqual(['fig:x', 'tbl:x']);
    expect(doc.defs.get('fig:x').usageCount).toBe(0);
    expect(doc.defs.get('tbl:x').usageCount).toBe(1);
    expect(doc.placements.map((p) => lines.join('\n').slice(p.from, p.to))).toEqual([
      '{#fig:x}', ': Data {#tbl:x}', '(@tbl:x)',
    ]);
  });

  test('a horizontal rule does not hide the entire note and BOM-prefixed YAML is skipped', () => {
    const doc = scan('---', '{#fig:x}', '(@fig:x)');
    expect(doc.defs.get('fig:x')).toMatchObject({ line: 1, usageCount: 1 });
    const yaml = scan('\uFEFF---', 'title: "{#fig:x}"', '...', '{#fig:x}');
    expect(yaml.definitions).toHaveLength(1);
    expect(yaml.defs.get('fig:x')).toMatchObject({ line: 3, duplicate: false });
  });

  test('keeps other labels and citations outside the table replacement', () => {
    const doc = scan('(@fig:a) : Data {#tbl:a}', '![A](a){#fig:a}');
    expect(doc.placements.map((p) => formatPlacement(p, doc, options).text)).toEqual([
      '(图1)', '表1 Data', '图1 A',
    ]);
    expect(doc.placements[0].to).toBeLessThanOrEqual(doc.placements[1].from);
  });

  test('reserves a fresh timestamp ID within the current document', () => {
    const time = new Date(2026, 0, 2, 3, 4);
    expect(nextFigureId(scan('{#tbl:202601020304}'), time)).toBe('202601020304');
    const doc = scan('{#fig:202601020304}', '{#fig:202601020304-2}');
    expect(nextFigureId(doc, time)).toBe('202601020304-3');
  });
});
