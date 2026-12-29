/**
 * Uma Disputa do começo ao fim, em centavos.
 *
 * As regras são do core (docs/adr/0015): quanto custa, quanto tempo há para
 * responder e o que cada desfecho faz com o saldo. `product-rules.spec.ts`
 * confere as constantes com ele.
 */
export const DISPUTE_FEE = 1500;
export const DISPUTE_RESPONSE_DAYS = 7;

/** A compra contestada. */
export const DISPUTED_AMOUNT = 25_000;

/** O disponível de antes: menos que a compra, para a Disputa passar do zero. */
const AVAILABLE_BEFORE = 20_000;

export type DisputeStage = 'approved' | 'open' | 'won' | 'lost' | 'overdue';

export interface Balance {
  readonly available: number;
  readonly blocked: number;
}

/** Um lançamento do extrato, com o que ele move em cada saldo. */
export interface Entry extends Balance {
  readonly type: string;
  readonly note: string;
}

const OPENED: readonly Entry[] = [
  {
    type: 'DISPUTE_OPENED',
    available: -DISPUTED_AMOUNT,
    blocked: DISPUTED_AMOUNT,
    note: 'Sai do disponível e fica bloqueado.',
  },
  {
    type: 'FEE_CHARGED',
    available: -DISPUTE_FEE,
    blocked: 0,
    note: 'A tarifa não volta, nem se você ganhar.',
  },
];

const WON: Entry = {
  type: 'DISPUTE_WON',
  available: DISPUTED_AMOUNT,
  blocked: -DISPUTED_AMOUNT,
  note: 'Volta do bloqueado para o disponível.',
};

const LOST: Entry = {
  type: 'DISPUTE_LOST',
  available: 0,
  blocked: -DISPUTED_AMOUNT,
  note: 'Sai do bloqueado e não volta.',
};

export const STATEMENTS: Readonly<Record<DisputeStage, readonly Entry[]>> = {
  approved: [],
  open: OPENED,
  won: [...OPENED, WON],
  lost: [...OPENED, LOST],
  overdue: [...OPENED, LOST],
};

export function balanceAt(stage: DisputeStage): Balance {
  return STATEMENTS[stage].reduce(
    (sum, entry) => ({
      available: sum.available + entry.available,
      blocked: sum.blocked + entry.blocked,
    }),
    { available: AVAILABLE_BEFORE, blocked: 0 },
  );
}
