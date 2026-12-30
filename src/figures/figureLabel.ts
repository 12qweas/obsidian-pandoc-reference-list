import { t } from '../lang/helpers';
import type { LabelIssue, PandocType } from './scanner';

export function issueMessage(issue: LabelIssue): string {
  switch (issue) {
    case 'missing': return t('No matching figure or table');
    case 'duplicate': return t('Duplicate ID. References point to the first definition.');
    case 'unused': return t('Not referenced in this document');
    default: return '';
  }
}

export function createFigureLabel(
  doc: Document,
  text: string,
  type: PandocType,
  isDef: boolean,
  issue: LabelIssue,
  jump?: () => void
): HTMLElement {
  const span = doc.createElement('span');
  span.textContent = text;
  span.classList.add('pandoc-widget', 'pandoc-' + type, isDef ? 'pandoc-def' : 'pandoc-ref');
  if (issue) {
    span.classList.add('pandoc-error');
    span.title = issueMessage(issue);
  }
  if (jump) {
    if (!issue) span.title = t('Jump to definition');
    span.setAttribute('role', 'link');
    span.tabIndex = 0;
    span.onmousedown = (event) => event.preventDefault();
    span.onclick = (event) => {
      event.preventDefault();
      event.stopPropagation();
      jump();
    };
    span.onkeydown = (event) => {
      if (event.key === 'Enter') span.click();
    };
  }
  return span;
}
