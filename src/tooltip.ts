import { TFile } from 'obsidian';
import clip from 'text-clipper';

import { t } from './lang/helpers';
import type ReferenceList from './main';

function citationTarget(target: EventTarget | null) {
  return (target as Element)?.closest?.<HTMLElement>('[data-citekey][data-source]');
}

export class TooltipManager {
  private tooltip?: HTMLDivElement;
  private anchor?: HTMLElement;
  private win?: Window;
  private timer?: number;
  private disposed = false;

  constructor(private plugin: ReferenceList) {
    plugin.register(() => {
      this.disposed = true;
      this.hideTooltip();
    });
  }

  private clearTimer() {
    if (this.timer !== undefined) this.win?.clearTimeout(this.timer);
    this.timer = undefined;
  }

  private onScroll = (event: Event) => {
    // Long notes can be scrolled inside the preview itself.
    if (event.target !== this.tooltip) this.hideTooltip();
  };

  hideTooltip = () => {
    this.clearTimer();
    this.win?.removeEventListener('scroll', this.onScroll, true);
    this.tooltip?.remove();
    this.anchor = this.tooltip = this.win = undefined;
  };

  private leave = () => {
    if (!this.tooltip) return this.hideTooltip();
    this.clearTimer();
    this.timer = this.win.setTimeout(this.hideTooltip, 150);
  };

  private enter = (el: HTMLElement) => {
    if (this.disposed || !this.plugin.settings.showCitekeyTooltips) return;
    if (this.anchor === el) {
      if (this.tooltip) this.clearTimer();
      return;
    }
    this.hideTooltip();
    const win = el.ownerDocument.defaultView;
    if (!win) return;
    this.anchor = el;
    this.win = win;
    win.addEventListener('scroll', this.onScroll, true);
    this.timer = win.setTimeout(() => this.showTooltip(el), this.plugin.settings.tooltipDelay);
  };

  private showTooltip(el: HTMLElement) {
    if (!el.isConnected || !this.plugin.settings.showCitekeyTooltips) return this.hideTooltip();
    const file = this.plugin.app.vault.getAbstractFileByPath(el.dataset.source);
    if (!(file instanceof TFile)) return this.hideTooltip();

    const doc = el.ownerDocument;
    const tooltip = doc.createElement('div');
    tooltip.className = 'pwc-tooltip';
    tooltip.classList.toggle('collapsed-links', !!this.plugin.settings.hideLinks);
    const { bibManager } = this.plugin;
    if (el.dataset.noteIndex) {
      const note = bibManager.getNoteForNoteIndex(file, el.dataset.noteIndex);
      if (note?.length) tooltip.append(...note);
    } else {
      const keys = el.dataset.citekey.split('|');
      for (const key of keys) {
        const html = bibManager.getBibForCiteKey(file, key);
        if (!html) continue;
        if (keys.length > 1) {
          const target = html.querySelector('.csl-right-inline') || html.querySelector('.csl-entry') || html;
          target.innerHTML = clip(target.innerHTML, 100, { html: true });
        }
        tooltip.append(html);
      }
    }

    if (!tooltip.hasChildNodes()) {
      tooltip.classList.add('is-missing');
      const message = doc.createElement('em');
      message.textContent = t('No citation found for ') + el.dataset.citekey;
      tooltip.append(message);
    }

    tooltip.addEventListener('pointerenter', () => this.clearTimer());
    tooltip.addEventListener('pointerleave', this.leave);
    tooltip.addEventListener('click', (event) => {
      if ((event.target as Element).closest?.('a, .clickable-icon')) this.hideTooltip();
    });
    this.tooltip = tooltip;
    doc.body.append(tooltip);
    const rect = el.getBoundingClientRect();
    const width = this.win.visualViewport?.width ?? this.win.innerWidth;
    const height = this.win.visualViewport?.height ?? this.win.innerHeight;
    const box = tooltip.getBoundingClientRect();
    const top = rect.bottom + box.height + 10 > height ? rect.top - box.height - 5 : rect.bottom + 5;
    tooltip.style.left = Math.max(0, Math.min(rect.left, width - box.width - 10)) + 'px';
    tooltip.style.top = Math.max(0, top) + 'px';
  }

  private pointerover = (event: PointerEvent) => {
    const el = citationTarget(event.target);
    if (el) this.enter(el);
  };

  private pointerout = (event: PointerEvent) => {
    if (this.anchor && this.anchor === citationTarget(event.target) &&
        this.anchor !== citationTarget(event.relatedTarget)) this.leave();
  };

  bindPreviewTooltipHandler(el: HTMLElement) {
    el.addEventListener('pointerover', this.pointerover);
    el.addEventListener('pointerout', this.pointerout);
  }

  getEditorTooltipHandler() {
    return { pointerover: this.pointerover, pointerout: this.pointerout };
  }
}
