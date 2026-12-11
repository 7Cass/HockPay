import { DISPUTE_STATUS_LABEL, type DisputeReason, disputeReasonLabel } from './dispute';

describe('Disputa: status e motivo', () => {
  it('traduz o motivo com as mesmas palavras no console e na mesa', () => {
    expect(disputeReasonLabel('fraudulent')).toBe('Fraude');
    expect(disputeReasonLabel('product_not_received')).toBe('Produto não recebido');
    expect(disputeReasonLabel('product_unacceptable')).toBe('Produto diferente do anunciado');
    expect(disputeReasonLabel('duplicate')).toBe('Cobrança duplicada');
  });

  it('mostra um motivo que ainda não conhece pelo próprio código', () => {
    expect(disputeReasonLabel('credit_not_processed' as DisputeReason)).toBe(
      'credit_not_processed',
    );
  });

  it('nomeia os quatro status', () => {
    expect(DISPUTE_STATUS_LABEL).toEqual({
      OPEN: 'Aberta',
      UNDER_REVIEW: 'Em análise',
      WON: 'Ganha',
      LOST: 'Perdida',
    });
  });
});
