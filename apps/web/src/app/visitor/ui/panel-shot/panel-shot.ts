import { Component } from '@angular/core';

/** What the panel's timeline says of a charge that went all the way, in order. */
const TIMELINE = [
  'Pagamento criado',
  'Pagamento confirmado',
  'Comprovante emitido',
  'Lançamento financeiro',
  'Webhook entregue',
  'Saldo liberado',
];

/**
 * A charge that already ended, in the panel's own payment screen, as it is. It is
 * a picture, so it ages: `panel-shot.spec.ts` checks that the panel still says it.
 */
@Component({
  selector: 'app-panel-shot',
  templateUrl: './panel-shot.html',
  styleUrl: './panel-shot.css',
})
export class PanelShot {
  /** Only what every cut of the picture shows: on a phone, it is the timeline alone. */
  protected readonly alt = `A linha do tempo de um pagamento no painel: ${TIMELINE.join(', ')}.`;
}
