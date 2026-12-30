import type { RenderedCitation, Segment } from './parser';

// Keep original UTF-16 offsets for the source. CodeMirror counts CRLF once,
// and reading-mode sections use inclusive, zero-based line numbers.
export function indexCitations(content: string, citations: RenderedCitation[]) {
  const editorCitations = new Map<number, RenderedCitation>();
  const citationLines: number[] = [];
  const breaks = /\r\n?|\n/g;
  let next = breaks.exec(content);
  let line = 0;
  let extra = 0;
  for (const citation of citations) {
    while (next && next.index < citation.from) {
      line++;
      extra += next[0].length - 1;
      next = breaks.exec(content);
    }
    editorCitations.set(citation.from - extra, citation);
    citationLines.push(line);
  }
  return { editorCitations, citationLines };
}

function lowerBound(lines: number[], target: number) {
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (lines[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function citationsForSection(
  { citations, citationLines }: { citations: RenderedCitation[]; citationLines: number[] },
  lineStart: number,
  lineEnd: number
) {
  return citations.slice(lowerBound(citationLines, lineStart), lowerBound(citationLines, lineEnd + 1));
}

export function findEditorCitation(
  indexed: Map<number, RenderedCitation> | undefined,
  parts: Segment[],
  offset: number
) {
  if (!parts.length) return;
  const citation = indexed?.get(offset + parts[0].from);
  // An edit can reach the viewport before the metadata cache catches up.
  if (citation?.data.length !== parts.length) return;
  if (parts.every((p, i) => p.type === citation.data[i].type && p.val === citation.data[i].val)) {
    return citation;
  }
}
