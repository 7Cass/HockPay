import { DatePipe } from '@angular/common';
import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { type DisputeView, disputeCommands, disputeResource } from '../../data/disputes';
import { MerchantSession } from '../../data/session';
import type { DisputeEvidenceInput } from '../../domain/api-contracts';
import { toApiFailure } from '../../domain/api-error';
import { paymentMethodCell } from '../../domain/charge-outcomes';
import {
  EVIDENCE_TEXT_MAX,
  canAnswerDispute,
  canSimulateDispute,
  deadlineLabel,
  deadlineTone,
  disputeReasonLabel,
  disputeStatusLabel,
  disputeStatusTone,
} from '../../domain/disputes';
import {
  MerButton,
  MerChip,
  MerCopy,
  MerField,
  MerNotice,
  MerPageHeader,
  MerPageState,
  MerPanel,
  MerStat,
} from '../../ui';

const DECIDERS: Readonly<Record<string, string>> = {
  OPERATOR: 'pela mesa',
  SYSTEM: 'pelo prazo',
  SIMULATION: 'pela simulação',
};

/**
 * O detalhe de uma Disputa: o que está em jogo, a resposta do lojista e o
 * desfecho.
 *
 * A Evidência se envia uma vez só e dentro do prazo. Por isso o formulário
 * existe só com a Disputa aberta e o prazo correndo, e depois dela a tela mostra exatamente o que foi enviado,
 * em leitura — o lojista precisa saber o que a mesa está lendo.
 */
@Component({
  selector: 'app-console-dispute-detail',
  standalone: true,
  imports: [
    DatePipe,
    RouterLink,
    MerButton,
    MerChip,
    MerCopy,
    MerField,
    MerNotice,
    MerPageHeader,
    MerPageState,
    MerPanel,
    MerStat,
  ],
  templateUrl: './dispute-detail.html',
  styleUrl: './dispute-detail.css',
})
export class ConsoleDisputeDetail {
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(MerchantSession);
  private readonly commands = disputeCommands();

  private readonly id = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('id') ?? '')),
    { initialValue: this.route.snapshot.paramMap.get('id') ?? '' },
  );

  protected readonly data = disputeResource(this.id);

  /** A leitura, até um comando devolver a Disputa como ela ficou. */
  protected readonly dispute = linkedSignal<DisputeView | null>(
    () => this.data.value()?.dispute ?? null,
  );

  protected readonly failure = computed(() =>
    this.data.error() ? toApiFailure(this.data.error()) : null,
  );

  protected readonly textMax = EVIDENCE_TEXT_MAX;

  /* ── Evidência ──────────────────────────────────────────────────────── */
  protected readonly text = signal('');
  protected readonly trackingCode = signal('');
  protected readonly deliveredAt = signal('');
  protected readonly orderUrl = signal('');
  protected readonly sending = signal(false);
  protected readonly sendError = signal('');

  /** Aberta e no prazo: vencido, a API já recusa a Evidência. */
  protected answerable(dispute: DisputeView): boolean {
    return canAnswerDispute(dispute);
  }

  protected readonly canSend = computed(
    () => this.text().trim().length > 0 && this.text().length <= EVIDENCE_TEXT_MAX,
  );

  protected async send(): Promise<void> {
    const current = this.dispute();
    if (!current || !this.canSend() || this.sending()) return;

    const input: DisputeEvidenceInput = {
      text: this.text().trim(),
      ...(this.trackingCode().trim() ? { trackingCode: this.trackingCode().trim() } : {}),
      ...(this.deliveredAt() ? { deliveredAt: this.deliveredAt() } : {}),
      ...(this.orderUrl().trim() ? { orderUrl: this.orderUrl().trim() } : {}),
    };

    this.sendError.set('');
    this.sending.set(true);
    const result = await this.commands.submitEvidence(current.id, input);
    this.sending.set(false);

    if (!result.ok) {
      this.sendError.set(result.failure.message);
      return;
    }
    this.dispute.set(result.value.dispute);
  }

  /* ── Simulação (TEST) ───────────────────────────────────────────────── */
  protected readonly canSimulate = computed(() => {
    const current = this.dispute();
    return !!current && canSimulateDispute(current.status, this.session.isLive());
  });
  protected readonly simulating = signal<'win' | 'lose' | null>(null);
  protected readonly simulateError = signal('');

  protected async simulate(outcome: 'win' | 'lose'): Promise<void> {
    const current = this.dispute();
    if (!current || this.simulating()) return;

    this.simulateError.set('');
    this.simulating.set(outcome);
    const result = await this.commands.simulate(current.id, outcome);
    this.simulating.set(null);

    if (!result.ok) {
      this.simulateError.set(result.failure.message);
      return;
    }
    this.dispute.set(result.value.dispute);
  }

  /* ── Leitura ────────────────────────────────────────────────────────── */
  protected reload(): void {
    this.data.reload();
  }

  protected statusLabel(status: string): string {
    return disputeStatusLabel(status);
  }

  protected statusTone(status: string) {
    return disputeStatusTone(status);
  }

  protected reasonLabel(reason: string): string {
    return disputeReasonLabel(reason);
  }

  protected deadline(dispute: DisputeView): string {
    return deadlineLabel(dispute);
  }

  protected deadlineTone(dispute: DisputeView) {
    return deadlineTone(dispute);
  }

  protected methodCell(dispute: DisputeView) {
    return paymentMethodCell(dispute.payment);
  }

  /** O desfecho em uma frase: quem decide agora, ou como terminou. */
  protected outcome(dispute: DisputeView): string {
    switch (dispute.status) {
      case 'OPEN':
        return canAnswerDispute(dispute)
          ? 'Aguardando a sua Evidência'
          : 'Prazo vencido sem Evidência';
      case 'UNDER_REVIEW':
        return 'Em análise pela mesa';
      default: {
        const by = dispute.decision ? DECIDERS[dispute.decision.by] : '';
        return [disputeStatusLabel(dispute.status), by].filter(Boolean).join(' ');
      }
    }
  }

  /** O que o desfecho fez com o dinheiro. */
  protected outcomeEffect(dispute: DisputeView): string {
    switch (dispute.status) {
      case 'WON':
        return 'O valor disputado voltou ao disponível. A Tarifa de Disputa não volta.';
      case 'LOST':
        return 'O valor disputado saiu do saldo de vez, e a taxa do pagamento não volta. A Tarifa de Disputa também não.';
      default:
        return 'O valor disputado está retido no bloqueado até o desfecho.';
    }
  }

  /**
   * Sem Evidência: o prazo venceu (a perda já veio, ou vem na próxima volta
   * do job), ou a simulação decidiu antes.
   */
  protected missingEvidence(dispute: DisputeView): string {
    if (dispute.status === 'OPEN') {
      return 'O prazo de resposta passou sem Evidência, e a Disputa será encerrada como perdida.';
    }
    return dispute.decision?.by === 'SYSTEM'
      ? 'O prazo passou sem resposta, e a Disputa foi perdida.'
      : 'Nenhuma Evidência foi enviada.';
  }

  protected money(cents?: number | null): string {
    return ((cents ?? 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
}
