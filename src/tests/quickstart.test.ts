import { readFileSync } from 'fs';
import { join } from 'path';
import CSL from 'citeproc';
import { editorLineSource, formatPlacement, scanEditor } from '../figures/scanner';
import { cite } from '../parser/citeproc';
import { getCitations, getMarkdownCitationSegments } from '../parser/parser';
import { locales, styles } from '../parser/tests/styles';

const examples = join(__dirname, '../../examples');
const note = readFileSync(join(examples, 'quickstart.md'), 'utf8');

test('the quickstart links to both captions and ignores the practice snippets', () => {
  const lines = note.split(/\r?\n/);
  const scan = scanEditor(editorLineSource({
    lineCount: () => lines.length,
    getLine: (i) => lines[i],
  }));
  const options = {
    figurePrefix: '图',
    tablePrefix: '表',
    enableIntegrityCheck: true,
    enableClickToJump: true,
  };
  const labels = scan.placements.map((p) => formatPlacement(p, scan, options));
  expect(labels.map((label) => label.text)).toEqual([
    '(图1)', '(表1)', '图1 图表引用预览', '表1 常用命令',
  ]);
  expect(labels.every((label) => label.issue === null)).toBe(true);
  expect(labels.slice(0, 2).map((label) => label.targetLine))
    .toEqual(scan.definitions.map((def) => def.line));
  expect(scan.definitions.map((def) => def.usageCount)).toEqual([1, 1]);
});

test('the bundled bibliography renders both quickstart citations offline', () => {
  expect(note).toMatch(/^---\r?\nbibliography: references\.json\r?\n/);
  const entries: { id: string; title: string }[] = JSON.parse(
    readFileSync(join(examples, 'references.json'), 'utf8')
  );
  const groups = getMarkdownCitationSegments(note).map((parts) => getCitations(parts));
  expect(groups.map((group) => group.citations.map((c) => c.id)))
    .toEqual([['customRef'], ['upstream']]);

  const engine = new CSL.Engine({
    retrieveLocale: () => locales['en-US'],
    retrieveItem: (id: string) => entries.find((entry) => entry.id === id),
  }, styles.apa);
  expect(cite(engine, groups)).toHaveLength(2);
  const bibliography = engine.makeBibliography()[1];
  expect(bibliography).toHaveLength(2);
  for (const entry of entries) expect(bibliography.join('')).toContain(entry.title);
});
