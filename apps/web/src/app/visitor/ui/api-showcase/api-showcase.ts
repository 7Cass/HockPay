import { Component, ElementRef, computed, signal, viewChild } from '@angular/core';
import { CURL_SAMPLE, NODE_SAMPLE, WEBHOOK_SAMPLE } from '../../domain/api-examples';
import { copyFeedback } from '../copy-feedback';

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
 * The three steps on the left, the request that takes them on the right.
 * Switching tabs slides the underline over and re-types the code line by line.
 */
@Component({
  selector: 'app-api-showcase',
  templateUrl: './api-showcase.html',
  styleUrl: './api-showcase.css',
})
export class ApiShowcase {
  private readonly code = viewChild.required<ElementRef<HTMLElement>>('code');

  protected readonly steps = [
    {
      title: 'Gere uma chave TEST',
      body: 'Crie a conta e abra uma loja. TEST e LIVE ficam isolados desde o primeiro pedido.',
    },
    {
      title: 'Crie a cobrança',
      body: 'Um POST /payments devolve QR, copia e cola e validade. Nenhum banco entra no caminho.',
    },
    {
      title: 'Escolha o final',
      body: 'confirm, fail ou expire. O webhook sai assinado, e a sua aplicação reage.',
    },
  ];

  protected readonly tabs = [
    { id: 'curl', label: 'cURL', code: CURL_SAMPLE },
    { id: 'node', label: 'Node', code: NODE_SAMPLE },
    { id: 'webhook', label: 'Webhook', code: WEBHOOK_SAMPLE },
  ];

  protected readonly activeTab = signal(this.tabs[0].id);
  protected readonly clipboard = copyFeedback();

  protected readonly tabIndex = computed(() =>
    this.tabs.findIndex((tab) => tab.id === this.activeTab()),
  );
  protected readonly activeCode = computed(() => this.tabs[this.tabIndex()]?.code ?? '');
  protected readonly activeLines = computed(() => this.activeCode().split('\n').map(tokenize));

  protected selectTab(id: string): void {
    this.activeTab.set(id);
    this.clipboard.clear();
    this.code().nativeElement.scrollLeft = 0;
  }
}
