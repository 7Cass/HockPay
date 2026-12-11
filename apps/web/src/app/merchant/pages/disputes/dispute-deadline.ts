import { Component, computed, input } from '@angular/core';

import type { DisputeStatus } from '../../domain/api-contracts';
import { deadlineLabel, deadlineTone } from '../../domain/disputes';

/**
 * Quanto falta para o Prazo de resposta, na lista e no detalhe da Disputa.
 *
 *   <app-dispute-deadline [dispute]="dispute" />
 *
 * O prazo só ganha cor enquanto corre: aperta em vermelho no último dia.
 */
@Component({
  selector: 'app-dispute-deadline',
  standalone: true,
  template: '{{ label() }}',
  styles: `
    :host {
      font-variant-numeric: tabular-nums;
      color: var(--mer-text-2);
    }

    :host([data-tone='warn']) {
      color: var(--mer-warn);
    }

    :host([data-tone='bad']) {
      color: var(--mer-bad);
    }
  `,
  host: { '[attr.data-tone]': 'tone()' },
})
export class DisputeDeadline {
  readonly dispute = input.required<{ status: DisputeStatus; respondBy: string }>();

  protected readonly label = computed(() => deadlineLabel(this.dispute()));
  protected readonly tone = computed(() => deadlineTone(this.dispute()));
}
