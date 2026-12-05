import { Component, computed, input, signal } from '@angular/core';

/**
 * Um identificador que se copia.
 *
 *   <mer-copy [value]="payment.id" [truncate]="12" />
 *
 * Existe porque metade do trabalho de investigar uma cobrança é levar um id
 * para outro lugar — o chamado, o log, o `curl`. Mostrar o id inteiro rouba a
 * linha; mostrar cortado sem poder copiar obriga a abrir o inspetor.
 *
 * O aviso de copiado volta sozinho depois de um segundo e meio, e o botão diz
 * o que faz por `aria-label`, não só pela mudança de texto.
 *
 * O check só aparece depois que o clipboard confirmou. A chave de API e o
 * segredo do webhook passam por aqui e aparecem uma vez só, ao lado de um "Já
 * guardei" que os apaga: um check sem cópia faria o lojista perder o valor.
 */
@Component({
  selector: 'mer-copy',
  standalone: true,
  template: `
    <button
      type="button"
      class="copy"
      [attr.aria-label]="label()"
      [title]="value() || ''"
      [disabled]="!value()"
      (click)="copy()"
    >
      <span class="mer-mono">{{ shown() }}</span>
      <span class="mark" [class.is-failed]="state() === 'failed'" aria-hidden="true">{{
        mark()
      }}</span>
    </button>
    @if (state() === 'failed') {
      <span class="manual" role="status">Não copiou: selecione e copie à mão.</span>
    }
  `,
  styleUrl: './copy.css',
  host: { class: 'mer-copy' },
})
export class MerCopy {
  readonly value = input<string | null | undefined>('');

  /** Quantos caracteres do começo ficam visíveis. `0` mostra inteiro. */
  readonly truncate = input(12);

  protected readonly state = signal<'idle' | 'copied' | 'failed'>('idle');

  protected readonly mark = computed(() => {
    const state = this.state();
    if (state === 'copied') return '✓';
    if (state === 'failed') return '!';
    return '⧉';
  });

  protected readonly label = computed(() => {
    const state = this.state();
    if (state === 'copied') return 'Copiado';
    if (state === 'failed') return 'Não foi possível copiar. Selecione o valor e copie à mão.';
    return `Copiar ${this.value()}`;
  });

  protected readonly shown = computed(() => {
    const value = this.value() ?? '';
    if (!value) return '—';

    const limit = this.truncate();
    return limit > 0 && value.length > limit ? `${value.slice(0, limit)}…` : value;
  });

  protected copy(): void {
    const value = this.value();
    if (!value) return;

    // `clipboard` não existe em contexto inseguro (http fora de localhost) nem
    // no jsdom, e a escrita pode ser recusada por permissão. Nos dois casos a
    // tela diz que não copiou, e o valor continua ali, selecionável.
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!clipboard) {
      this.state.set('failed');
      return;
    }

    clipboard.writeText(value).then(
      () => {
        this.state.set('copied');
        setTimeout(() => this.state.set('idle'), 1500);
      },
      () => this.state.set('failed'),
    );
  }
}
