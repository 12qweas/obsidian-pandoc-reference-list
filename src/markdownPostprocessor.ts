import type { MarkdownPostProcessorContext } from 'obsidian';

import type ReferenceList from './main';
import { RenderedCitation, Segment, SegmentType, getCitationSegments } from './parser/parser';

function signature(segments: Segment[]) {
  return JSON.stringify(segments.map(({ type, val }) => [type, val]));
}

function groupCitations(citations: RenderedCitation[]) {
  // Identical citations can have different footnote numbers or abbreviated forms.
  const byText = new Map<string, RenderedCitation[]>();
  for (let i = citations.length - 1; i >= 0; i--) {
    const citation = citations[i];
    const key = signature(citation.data);
    if (!byText.has(key)) byText.set(key, []);
    byText.get(key).push(citation);
  }
  return byText;
}

export function processCiteKeys(plugin: ReferenceList) {
  return (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    const section = ctx.getSectionInfo(el);
    // Print mode provides the entire preview without section information.
    if (!section && !el.classList.contains('markdown-preview-view')) return;
    const { bibManager, settings } = plugin;
    const cache = bibManager.getCacheForPath(ctx.sourcePath);
    if (!cache) return;
    const citations = section
      ? bibManager.getCitationsForSection(ctx.sourcePath, section.lineStart, section.lineEnd)
      : cache.citations;
    if (!citations.length && !cache.unresolvedKeys.size) return;

    const byText = groupCitations(citations);
    const doc = el.ownerDocument;
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let node: Node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue.includes('@')) continue;
      if (node.parentElement?.closest(
        'code, pre, .math, .pandoc-widget, .pandoc-citation, .pandoc-citation-formatting'
      )) continue;
      nodes.push(node as Text);
    }

    for (const node of nodes) {
      const inLink = !!node.parentElement?.closest('a');
      if (inLink && !settings.renderLinkCitations) continue;
      // Reconstruct the Markdown link label for parsing only.
      const text = inLink ? '[' + node.data + ']' : node.data;
      const start = inLink ? 1 : 0;
      const end = start + node.length;
      const matches = getCitationSegments(text, !settings.renderLinkCitations);
      if (!matches.length) continue;

      const frag = doc.createDocumentFragment();
      let pos = start;
      for (const match of matches) {
        const rendered = byText.get(signature(match))?.pop();
        if (rendered) {
          const from = Math.max(start, match[0].from);
          const to = Math.min(end, match[match.length - 1].to);
          const span = doc.createElement('span');
          span.className = 'pandoc-citation is-resolved';
          span.dataset.citekey = rendered.citations.map((c) => c.id).join('|');
          span.dataset.source = ctx.sourcePath;
          if (rendered.note) span.dataset.noteIndex = String(rendered.noteIndex);

          if (!settings.renderCitationsReadingMode) {
            span.textContent = text.slice(from, to);
          } else if (rendered.val.includes('<')) {
            const parsed = new DOMParser().parseFromString(rendered.val, 'text/html');
            span.append(...Array.from(parsed.body.childNodes));
          } else {
            span.textContent = rendered.val;
          }
          plugin.tooltipManager.bindPreviewTooltipHandler(span);
          frag.append(text.slice(pos, from), span);
          pos = to;
          continue;
        }

        for (const [index, part] of match.entries()) {
          const from = Math.max(start, part.from);
          const to = Math.min(end, part.to);
          if (from >= to) continue;
          const span = doc.createElement('span');
          const isKey = part.type === SegmentType.key;
          span.className = isKey ? 'pandoc-citation' : 'pandoc-citation-formatting ' + part.type;
          if (isKey) {
            span.dataset.citekey = part.val;
            span.dataset.source = ctx.sourcePath;
            plugin.tooltipManager.bindPreviewTooltipHandler(span);
          }
          if (isKey || part.type === SegmentType.at) {
            const key = isKey ? part.val : match[index + 1]?.val;
            if (cache.resolvedKeys.has(key)) span.classList.add('is-resolved');
            if (cache.unresolvedKeys.has(key)) span.classList.add('is-unresolved');
          }
          span.textContent = text.slice(from, to);
          frag.append(text.slice(pos, from), span);
          pos = to;
        }
      }

      frag.append(text.slice(pos, end));
      node.replaceWith(frag);
    }
  };
}
