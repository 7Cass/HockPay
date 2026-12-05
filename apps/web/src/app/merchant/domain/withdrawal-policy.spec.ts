import type { WithdrawalPolicy } from './api-contracts';
import {
  withdrawalBlocker,
  withdrawalCeiling,
  withdrawalNet,
  withdrawalTerms,
  withdrawalTodayLeft,
} from './withdrawal-policy';

/** A regra como a API devolve hoje, com o dia ainda vazio. */
const POLICY: WithdrawalPolicy = {
  policy: {
    feeInCents: 199,
    minAmountInCents: 1000,
    maxAmountInCents: 500000,
    dailyAmountLimitInCents: 1000000,
    dailyCountLimit: 10,
  },
  today: {
    requestedAmountInCents: 0,
    requestedCount: 0,
    remainingAmountInCents: 1000000,
    remainingCount: 10,
  },
};

function withToday(today: Partial<WithdrawalPolicy['today']>): WithdrawalPolicy {
  return { ...POLICY, today: { ...POLICY.today, ...today } };
}

const ok = { amount: 25000, available: 100000, hasVerifiedAccount: true };

describe('política de saque', () => {
  it('libera o saque que cabe em tudo', () => {
    expect(withdrawalBlocker(ok, POLICY)).toBeNull();
  });

  it('pede destino antes de olhar valor', () => {
    // Sem conta não há o que validar, e reclamar do valor primeiro mandaria o
    // lojista corrigir o campo errado.
    const blocker = withdrawalBlocker({ ...ok, hasVerifiedAccount: false, amount: 1 }, POLICY);

    expect(blocker).toContain('conta Pix verificada');
  });

  it('recusa abaixo do mínimo e acima do máximo, com o valor na frase', () => {
    // `toLocaleString` separa `R$` do número com espaço não separável (U+00A0),
    // e não com espaço comum — comparar a frase inteira falharia por um byte
    // invisível. O que importa aqui é o número estar na mensagem.
    expect(withdrawalBlocker({ ...ok, amount: 999 }, POLICY)).toContain('10,00');
    expect(withdrawalBlocker({ ...ok, amount: 500001, available: 9999999 }, POLICY)).toContain(
      '5.000,00',
    );
  });

  it('usa os números que a API mandou, e não os de hoje', () => {
    // O ponto de a regra vir da API: se o mínimo mudar lá, a tela muda junto.
    const stricter = { ...POLICY, policy: { ...POLICY.policy, minAmountInCents: 50000 } };

    expect(withdrawalBlocker(ok, stricter)).toContain('500,00');
  });

  it('recusa o que passa do saldo disponível', () => {
    expect(withdrawalBlocker({ ...ok, amount: 50000, available: 49999 }, POLICY)).toContain(
      'Saldo disponível insuficiente',
    );
  });

  it('recusa saque cujo líquido não sobraria', () => {
    // O mínimo (R$ 10) é maior que a taxa, então este caso só aparece se a
    // política mudar — e aí o teste avisa antes do lojista.
    const lowMin = { ...POLICY, policy: { ...POLICY.policy, minAmountInCents: 100 } };

    expect(withdrawalBlocker({ ...ok, amount: 199 }, lowMin)).toContain('líquido');
  });

  describe('limite do dia', () => {
    it('recusa quando o dia já gastou todos os saques, antes de olhar o valor', () => {
      const blocker = withdrawalBlocker({ ...ok, amount: 1 }, withToday({ remainingCount: 0 }));

      expect(blocker).toContain('10 saques por dia');
    });

    it('recusa o que passa do que ainda cabe hoje, dizendo quanto cabe', () => {
      const blocker = withdrawalBlocker(
        { ...ok, amount: 30000 },
        withToday({ remainingAmountInCents: 25000 }),
      );

      expect(blocker).toContain('250,00');
    });

    it('aceita exatamente o que ainda cabe hoje', () => {
      // A API recusa só o que passa do limite; o limite em si cabe.
      expect(withdrawalBlocker(ok, withToday({ remainingAmountInCents: 25000 }))).toBeNull();
    });
  });

  describe('líquido', () => {
    it('desconta a taxa fixa', () => {
      expect(withdrawalNet(25000, POLICY)).toBe(25000 - 199);
    });

    it('nunca fica negativo', () => {
      expect(withdrawalNet(50, POLICY)).toBe(0);
    });
  });

  describe('teto', () => {
    it('é o saldo, quando ele cabe no máximo e no dia', () => {
      expect(withdrawalCeiling(120000, POLICY)).toBe(120000);
    });

    it('é o máximo por saque, quando o saldo passa dele', () => {
      expect(withdrawalCeiling(900000, POLICY)).toBe(500000);
    });

    it('é o que ainda cabe hoje, quando o dia aperta mais que o resto', () => {
      expect(withdrawalCeiling(900000, withToday({ remainingAmountInCents: 70000 }))).toBe(70000);
    });

    it('é zero quando nem o mínimo cabe — a tela desliga o botão', () => {
      expect(withdrawalCeiling(500, POLICY)).toBe(0);
      expect(withdrawalCeiling(900000, withToday({ remainingAmountInCents: 500 }))).toBe(0);
    });

    it('é zero quando o dia já gastou todos os saques', () => {
      expect(withdrawalCeiling(900000, withToday({ remainingCount: 0 }))).toBe(0);
    });
  });

  describe('frases', () => {
    it('a regra inteira, com faixa e dia', () => {
      const terms = withdrawalTerms(POLICY);

      expect(terms).toContain('10,00');
      expect(terms).toContain('5.000,00');
      expect(terms).toContain('10 saques');
      expect(terms).toContain('10.000,00');
    });

    it('o que sobra hoje, no singular quando é um', () => {
      expect(
        withdrawalTodayLeft(withToday({ remainingAmountInCents: 4000, remainingCount: 1 })),
      ).toMatch(/40,00 em 1 saque$/);
      expect(withdrawalTodayLeft(POLICY)).toMatch(/10\.000,00 em 10 saques$/);
    });
  });
});
