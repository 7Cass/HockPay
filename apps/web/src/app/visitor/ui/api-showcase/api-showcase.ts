import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CURL_SAMPLE, NODE_SAMPLE, WEBHOOK_SAMPLE } from '../../domain/api-examples';
import { Reveal } from '../reveal';

interface Token {
  readonly text: string;
  readonly kind: 'plain' | 'str' | 'comment';
}

/** Just enough highlighting for a landing: comments dim, string literals lit. */
function tokenize(line: string): readonly Token[] {
  if (/^\s*(#|\/\/)/.test(line)) return [{ text: line, kind: 'comment' }];
  return line
    .split(/("[^"]*"|`[^`]*`)/)
    .filter(Boolean)
    .map((text) => ({ text, kind: /^["`]/.test(text) ? 'str' : 'plain' }));
}

/**
 * "Integração": the pitch on the left, the request on the right. Switching
 * tabs slides the underline over and re-types the code line by line.
 */
@Component({
  selector: 'app-api-showcase',
  imports: [Reveal],
  templateUrl: './api-showcase.html',
  styleUrl: './api-showcase.css',
})
export class ApiShowcase {
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly code = viewChild.required<ElementRef<HTMLElement>>('code');

  protected readonly checks = [
    'Idempotency-Key nativo em toda escrita',
    'Webhooks assinados com HMAC, retry e backoff',
    'Chaves TEST e LIVE isoladas por loja',
  ];

  protected readonly tabs = [
    { id: 'curl', label: 'cURL', code: CURL_SAMPLE },
    { id: 'node', label: 'Node', code: NODE_SAMPLE },
    { id: 'webhook', label: 'Webhook', code: WEBHOOK_SAMPLE },
  ];

  protected readonly activeTab = signal(this.tabs[0].id);
  protected readonly copied = signal(false);

  protected readonly tabIndex = computed(() =>
    this.tabs.findIndex((tab) => tab.id === this.activeTab()),
  );
  private readonly activeCode = computed(() => this.tabs[this.tabIndex()]?.code ?? '');
  protected readonly activeLines = computed(() => this.activeCode().split('\n').map(tokenize));

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      for (const id of this.timers) clearTimeout(id);
    });
  }

  protected selectTab(id: string): void {
    this.activeTab.set(id);
    this.copied.set(false);
    this.code().nativeElement.scrollLeft = 0;
  }

  protected async copyCode(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.activeCode());
      this.copied.set(true);
      const id = setTimeout(() => {
        this.timers.delete(id);
        this.copied.set(false);
      }, 1800);
      this.timers.add(id);
    } catch {
      this.copied.set(false);
    }
  }
}
