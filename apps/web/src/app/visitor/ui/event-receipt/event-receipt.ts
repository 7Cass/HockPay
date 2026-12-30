import { Component, computed, input } from '@angular/core';
import { EVENT_EXAMPLES } from '../../domain/api-examples';
import { money } from '../../domain/money';

export interface ReceiptLine {
  readonly id: number;
  readonly name: string;
  readonly note: string;
  readonly tone: 'neutral' | 'ok' | 'bad' | 'warn';
  readonly time: string;
}

type ReceiptStatus = 'pending' | 'confirmed' | 'failed' | 'expired';

const { amount, fee, netAmount } = EVENT_EXAMPLES.confirmed.data;

const STAMPS: Partial<Record<ReceiptStatus, string>> = {
  confirmed: 'Pago',
  failed: 'Falhou',
  expired: 'Expirado',
};

/**
 * A charge as a thermal receipt: each event prints in, left to right, and a
 * rubber stamp lands by the price once it has an ending. Only a confirmed
 * charge moves money, so only then the sum at the foot is not zero.
 */
@Component({
  selector: 'app-event-receipt',
  templateUrl: './event-receipt.html',
  styleUrl: './event-receipt.css',
})
export class EventReceipt {
  readonly chargeId = input.required<string>();
  readonly lines = input.required<readonly ReceiptLine[]>();
  readonly status = input.required<ReceiptStatus>();
  /** What is left of the QR, while the charge waits. */
  readonly clock = input.required<string>();
  /** The line under a charge that waits for someone, or nothing. */
  readonly prompt = input('');

  protected readonly today = new Date().toLocaleDateString('pt-BR');
  protected readonly price = money(amount);
  protected readonly stamp = computed(() => STAMPS[this.status()] ?? '');

  protected readonly sum = computed(() => {
    const status = this.status();
    const show = (cents: number) =>
      status === 'pending' ? '…' : money(status === 'confirmed' ? cents : 0);
    return [
      { label: 'Cobrado', value: show(amount) },
      { label: 'Taxa simulada', value: show(fee) },
      { label: 'Líquido', value: show(netAmount) },
    ];
  });
}
