import {
  LEDGER_QUERY,
  WITHDRAWAL_QUERY,
  ledgerFlow,
  ledgerLabel,
  ledgerParams,
  signedNet,
  withdrawalsParams,
} from './money';

describe('parâmetros do dinheiro', () => {
  describe('extrato', () => {
    it('manda só página e limite sem filtro', () => {
      expect(ledgerParams(LEDGER_QUERY)).toEqual({ page: 1, limit: 20 });
    });

    it('leva tipo e período quando escolhidos', () => {
      const params = ledgerParams({
        ...LEDGER_QUERY,
        type: 'WITHDRAWAL_SENT',
        startDate: '2026-09-01',
        endDate: '2026-09-15',
        page: 2,
      });

      expect(params).toEqual({
        page: 2,
        limit: 20,
        type: 'WITHDRAWAL_SENT',
        startDate: new Date(2026, 8, 1, 0, 0, 0, 0).toISOString(),
        endDate: new Date(2026, 8, 15, 23, 59, 59, 999).toISOString(),
      });
    });

    it('traduz o tipo técnico para frase de dinheiro', () => {
      expect(ledgerLabel('WITHDRAWAL_RESERVED')).toBe('Saque reservado');
      expect(ledgerLabel('PAYMENT_RELEASED')).toBe('Saldo liberado');
    });

    it('devolve o próprio tipo quando não conhece', () => {
      expect(ledgerLabel('ALGO_NOVO')).toBe('ALGO_NOVO');
    });

    it('o sinal vem do tipo, porque a API grava todo lançamento sem sinal', () => {
      // Saída do saldo: negativa.
      expect(signedNet({ type: 'REFUND_DEDUCTED', netAmount: 2459 })).toBe(-2459);
      expect(signedNet({ type: 'WITHDRAWAL_SENT', netAmount: 5000 })).toBe(-5000);
      // Entrada: positiva.
      expect(signedNet({ type: 'PAYMENT_RECEIVED', netAmount: 9835 })).toBe(9835);
      // Troca de balde: sem sinal, com o caminho.
      expect(ledgerFlow({ type: 'WITHDRAWAL_RESERVED', netAmount: 5000 })).toEqual({
        direction: 'move',
        route: 'Disponível → Bloqueado',
      });
      expect(ledgerFlow({ type: 'PAYMENT_RELEASED', netAmount: 9835 }).direction).toBe('move');
      expect(ledgerFlow({ type: 'NEGATIVE_COMPENSATED', netAmount: 900 }).direction).toBe('info');
    });

    it('o ajuste, que vai para os dois lados, segue o número', () => {
      expect(signedNet({ type: 'ADJUSTMENT', netAmount: -300 })).toBe(-300);
      expect(ledgerFlow({ type: 'ADJUSTMENT', netAmount: 300 }).direction).toBe('credit');
    });
  });

  describe('saques', () => {
    it('traduz "conta" da tela para `bankAccountId` da API', () => {
      const params = withdrawalsParams({ ...WITHDRAWAL_QUERY, account: 'bank_1' });

      expect(params).toEqual({ page: 1, limit: 20, bankAccountId: 'bank_1' });
    });

    it('leva status e busca, ignorando espaço em branco', () => {
      const params = withdrawalsParams({
        ...WITHDRAWAL_QUERY,
        status: 'FAILED',
        q: '  E2E123  ',
      });

      expect(params).toEqual({ page: 1, limit: 20, status: 'FAILED', q: 'E2E123' });
    });

    it('não manda filtro vazio', () => {
      expect(withdrawalsParams(WITHDRAWAL_QUERY)).toEqual({ page: 1, limit: 20 });
    });

    it('manda o período como o dia inteiro do lojista, não meia-noite UTC', () => {
      const params = withdrawalsParams({
        ...WITHDRAWAL_QUERY,
        startDate: '2026-12-04',
        endDate: '2026-12-04',
      });

      expect(params['startDate']).toBe(new Date(2026, 11, 4, 0, 0, 0, 0).toISOString());
      expect(params['endDate']).toBe(new Date(2026, 11, 4, 23, 59, 59, 999).toISOString());
    });
  });
});
