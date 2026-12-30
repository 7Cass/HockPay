import { Component, DOCUMENT, inject, input } from '@angular/core';
import { copyFeedback } from '../copy-feedback';

/**
 * The project runs on a computer, and this page may be open on a phone: sends the
 * address of the first step over, by the phone's own share sheet or, without one, by
 * the clipboard. It only shows where a finger is what points.
 */
@Component({
  selector: 'app-send-link',
  template: `
    <button type="button" [class]="'lp-pill ' + size()" (click)="send()">
      <!-- Os dois textos ocupam o mesmo lugar: o botão não muda de largura, e nada em volta anda. -->
      <span class="says">
        <span [class.is-away]="clipboard.copied()">{{ says() }}</span>
        <span [class.is-away]="!clipboard.copied()">Link copiado</span>
      </span>
    </button>
    @if (clipboard.failed()) {
      <p role="alert">
        O navegador não deixou copiar. O link é <span class="address">{{ address }}</span>
      </p>
    }
    <p class="sr-only" role="status">{{ clipboard.copied() ? 'Link copiado' : '' }}</p>
  `,
  styles: `
    :host {
      display: none;
      gap: 0.6rem;
      justify-items: start;
    }

    @media (pointer: coarse) {
      :host {
        display: grid;
      }
    }

    .says {
      display: grid;
      justify-items: center;
    }

    .says > * {
      grid-area: 1 / 1;
    }

    .is-away {
      visibility: hidden;
    }

    .address {
      color: var(--color-bone);
      user-select: all;
    }
  `,
})
export class SendLink {
  readonly size = input<'' | 'lp-pill-lg' | 'lp-pill-xl'>('');

  /** The bar has room for less. */
  readonly says = input('Enviar o link ao meu computador');

  protected readonly address = `${inject(DOCUMENT).location.origin}/#subir`;
  protected readonly clipboard = copyFeedback();

  protected async send(): Promise<void> {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'HockPay', url: this.address });
        return;
      } catch (error) {
        // Changed their mind: nothing failed, and there is nothing to copy.
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    await this.clipboard.copy(this.address);
  }
}
