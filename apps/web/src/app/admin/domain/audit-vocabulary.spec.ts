import { actionLabel, actionTone, readableChanges } from './audit-vocabulary';

describe('audit vocabulary', () => {
  it('names every action the backend can record', () => {
    expect(actionLabel('store.live_approved')).toBe('Aprovou LIVE');
    expect(actionLabel('store.commercial_terms_changed')).toBe('Mudou condição comercial');
    expect(actionLabel('store.investigated')).toBe('Abriu para investigar');
    expect(actionTone('store.live_suspended')).toBe('bad');
    expect(actionTone('store.investigated')).toBe('neutral');
  });

  it('names the verdicts on a Suspicion, and reads the line in desk words', () => {
    expect(actionLabel('store.suspicion_confirmed')).toBe('Confirmou Suspeita');
    expect(actionTone('store.suspicion_confirmed')).toBe('bad');
    expect(actionLabel('store.suspicion_dismissed')).toBe('Descartou Suspeita');
    expect(actionTone('store.suspicion_dismissed')).toBe('neutral');
    expect(
      readableChanges(null, { suspicionId: 'suspicion-1', type: 'VOLUME', verdict: 'CONFIRMED' }),
    ).toEqual([
      { field: 'Suspeita', before: '—', after: 'suspicion-1' },
      { field: 'Tipo', before: '—', after: 'Volume' },
      { field: 'Veredito', before: '—', after: 'Confirmada' },
    ]);
    expect(
      readableChanges(null, {
        suspicionId: 'suspicion-2',
        type: 'ATYPICAL_AMOUNT',
        verdict: 'DISMISSED',
      }),
    ).toContainEqual({ field: 'Tipo', before: '—', after: 'Valor atípico' });
    expect(
      readableChanges(null, {
        suspicionId: 'suspicion-3',
        type: 'RAPID_PAYMENTS',
        verdict: 'CONFIRMED',
      }),
    ).toContainEqual({ field: 'Tipo', before: '—', after: 'Transações rápidas' });
    expect(
      readableChanges(null, {
        suspicionId: 'suspicion-4',
        type: 'DECLINE_RATE',
        verdict: 'DISMISSED',
      }),
    ).toContainEqual({ field: 'Tipo', before: '—', after: 'Taxa de Recusa' });
    expect(
      readableChanges(null, {
        suspicionId: 'suspicion-5',
        type: 'DISPUTE_RATE',
        verdict: 'CONFIRMED',
      }),
    ).toContainEqual({ field: 'Tipo', before: '—', after: 'Índice de Disputa' });
  });

  it('names the decisions on a Disputa, and reads the outcome, the amount and the ledger', () => {
    expect(actionLabel('store.dispute_won')).toBe('Decidiu Disputa: ganha');
    expect(actionTone('store.dispute_won')).toBe('ok');
    expect(actionLabel('store.dispute_lost')).toBe('Decidiu Disputa: perdida');
    expect(actionTone('store.dispute_lost')).toBe('bad');
    expect(
      readableChanges(
        { disputeStatus: 'UNDER_REVIEW' },
        {
          disputeId: 'dispute-1',
          paymentId: 'pay-1',
          environment: 'TEST',
          disputeStatus: 'WON',
          amount: 10000,
        },
      ),
    ).toEqual([
      { field: 'Status da Disputa', before: 'Em análise', after: 'Ganha' },
      { field: 'Disputa', before: '—', after: 'dispute-1' },
      { field: 'Pagamento', before: '—', after: 'pay-1' },
      { field: 'Ambiente', before: '—', after: 'TEST' },
      { field: 'Valor', before: '—', after: 'R$ 100,00' },
    ]);
  });

  it('echoes an action it does not know instead of blanking the row', () => {
    expect(actionLabel('store.something_new')).toBe('store.something_new');
    expect(actionTone('store.something_new')).toBe('neutral');
  });

  it('reads a condition change by method, and only what moved', () => {
    expect(
      readableChanges(
        {
          PIX: { feePercent: 1.5, feeFixed: 15, releaseDays: 30 },
          CREDIT_CARD: { feePercent: 1.5, feeFixed: 15, releaseDays: 30 },
        },
        {
          PIX: { feePercent: 1.19, feeFixed: 0, releaseDays: 1 },
          CREDIT_CARD: { feePercent: 1.5, feeFixed: 39, releaseDays: 30 },
        },
      ),
    ).toEqual([
      { field: 'Pix · Taxa variável', before: '1.5%', after: '1.19%' },
      { field: 'Pix · Taxa fixa', before: 'R$ 0,15', after: 'R$ 0,00' },
      { field: 'Pix · Prazo de liberação', before: '30 dias', after: '1 dia' },
      { field: 'Cartão de crédito · Taxa fixa', before: 'R$ 0,15', after: 'R$ 0,39' },
    ]);
  });

  it('says nothing about a method whose line did not move', () => {
    const line = () => ({ feePercent: 1.5, feeFixed: 15, releaseDays: 30 });
    expect(
      readableChanges(
        { PIX: line(), CREDIT_CARD: line() },
        { PIX: line(), CREDIT_CARD: { ...line(), releaseDays: 2 } },
      ),
    ).toEqual([
      { field: 'Cartão de crédito · Prazo de liberação', before: '30 dias', after: '2 dias' },
    ]);
  });

  it('opens a method that only exists on one side, and shows a malformed one as it came', () => {
    expect(readableChanges({}, { PIX: { feePercent: 1.5 } })).toEqual([
      { field: 'Pix · Taxa variável', before: '—', after: '1.5%' },
    ]);
    expect(readableChanges({ PIX: { feePercent: 1.5 } }, { PIX: 'x' })).toEqual([
      { field: 'PIX', before: '{"feePercent":1.5}', after: 'x' },
    ]);
  });

  it('keeps reading the lines from before the condition had methods', () => {
    expect(
      readableChanges(
        { feePercent: 1.5, feeFixed: 15, settlementDays: 30 },
        { feePercent: 2.9, feeFixed: 39, settlementDays: 2 },
      ),
    ).toEqual([
      { field: 'Taxa variável', before: '1.5%', after: '2.9%' },
      { field: 'Taxa fixa', before: 'R$ 0,15', after: 'R$ 0,39' },
      { field: 'Prazo de liberação', before: '30 dias', after: '2 dias' },
    ]);
  });

  it('leaves out what did not move in those lines too, so what moved stays visible', () => {
    expect(
      readableChanges(
        { feePercent: 1.5, feeFixed: 15, settlementDays: 30 },
        { feePercent: 1.5, feeFixed: 15, settlementDays: 2 },
      ),
    ).toEqual([{ field: 'Prazo de liberação', before: '30 dias', after: '2 dias' }]);
  });

  it('reads a LIVE decision with the desk vocabulary', () => {
    expect(readableChanges({ liveStatus: 'PENDING' }, { liveStatus: 'APPROVED' })).toEqual([
      { field: 'Habilitação LIVE', before: 'Pendente', after: 'Aprovada' },
    ]);
  });

  it('says nothing for a line that changed no state, like an investigation', () => {
    expect(readableChanges(null, null)).toEqual([]);
  });

  it('shows a field that only exists on one side as a change, not as silence', () => {
    expect(readableChanges({}, { liveStatus: 'APPROVED' })).toEqual([
      { field: 'Habilitação LIVE', before: '—', after: 'Aprovada' },
    ]);
  });

  it('degrades to key and value for a field it has no words for', () => {
    expect(readableChanges({ riskScore: 12 }, { riskScore: 87 })).toEqual([
      { field: 'riskScore', before: '12', after: '87' },
    ]);
  });

  it('shows a known field in an unexpected shape as JSON, never as [object Object]', () => {
    expect(
      readableChanges(
        { feePercent: 1.5, liveStatus: 'PENDING', settlementDays: 30 },
        {
          feePercent: { value: 2.9 },
          liveStatus: { status: 'APPROVED' },
          settlementDays: { days: 2 },
        },
      ),
    ).toEqual([
      { field: 'Taxa variável', before: '1.5%', after: '{"value":2.9}%' },
      { field: 'Habilitação LIVE', before: 'Pendente', after: '{"status":"APPROVED"}' },
      { field: 'Prazo de liberação', before: '30 dias', after: '{"days":2} dias' },
    ]);
  });

  it('says one day in the singular, because the trail is read by people', () => {
    expect(readableChanges({ settlementDays: 30 }, { settlementDays: 1 })[0].after).toBe('1 dia');
  });
});
