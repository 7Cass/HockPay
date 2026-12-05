import { Component, booleanAttribute, input, output } from '@angular/core';

import { AdmButton } from '../button/button';

/**
 * O rodapé de uma listagem: onde mora a consciência de posição.
 *
 *   <adm-pagination [label]="range()"
 *                   [canPrev]="offset() > 0"
 *                   [canNext]="queue.hasMore()"
 *                   (previous)="goToOffset(offset() - limit)"
 *                   (next)="goToOffset(offset() + limit)" />
 *
 * Sem número de página clicável: a mesa anda uma página por vez, por
 * `offset`. O que o rodapé diz é onde se está, de quantos, e para onde dá para
 * ir. A conta da faixa e do total é de quem chama, dentro de `label`
 * ("21–40 de 45 · página 2 de 3").
 */
@Component({
  selector: 'adm-pagination',
  standalone: true,
  imports: [AdmButton],
  template: `
    <span class="count">{{ label() }}</span>

    <span class="actions">
      <ng-content />

      <button
        admButton
        type="button"
        variant="quiet"
        size="sm"
        [disabled]="!canPrev()"
        (click)="previous.emit()"
      >
        Anterior
      </button>
      <button
        admButton
        type="button"
        variant="quiet"
        size="sm"
        [disabled]="!canNext()"
        (click)="next.emit()"
      >
        Próxima
      </button>
    </span>
  `,
  styleUrl: './pagination.css',
  host: {
    class: 'adm-pagination',
    '[class.is-bare]': 'bare()',
  },
})
export class AdmPagination {
  /** O que esta página cobre — "21–40 de 45 · página 2 de 3". */
  readonly label = input('');

  readonly canPrev = input(false, { transform: booleanAttribute });
  readonly canNext = input(false, { transform: booleanAttribute });

  /** Sem a faixa de fundo, para quando o rodapé não fecha um painel. */
  readonly bare = input(false, { transform: booleanAttribute });

  readonly previous = output<void>();
  readonly next = output<void>();
}
