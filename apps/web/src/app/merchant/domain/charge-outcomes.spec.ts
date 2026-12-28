import type { PaymentObject } from './api-contracts';
import {
  cardExpiryLabel,
  cardTailLabel,
  canSimulateLink,
  declineLabel,
  isLinkTerminal,
  linkSimulationBlocker,
  linkTone,
  outcomesFor,
  paymentMethodCell,
  refundBlocker,
  refundableAmount,
} from './charge-outcomes';

describe('desfechos de uma cobrança', () => {
  it('oferece os três finais de uma cobrança viva', () => {
    expect(outcomesFor('PENDING').map((o) => o.action)).toEqual(['confirm', 'fail', 'expire']);
  });

  it('oferece só a liberação depois de confirmada', () => {
    // É o que o worker faria sozinho na data prevista.
    expect(outcomesFor('CONFIRMED').map((o) => o.action)).toEqual(['release']);
  });

  it('não oferece nada em estado morto', () => {
    for (const status of ['RELEASED', 'FAILED', 'EXPIRED', 'REFUNDED']) {
      expect(outcomesFor(status)).toEqual([]);
    }
  });

  it('é indiferente a caixa', () => {
    expect(outcomesFor('pending')).toHaveLength(3);
  });

  it('descreve o efeito de cada ação', () => {
    // O segundo passo da confirmação lê isso; sem frase, o botão vira aposta.
    for (const outcome of outcomesFor('PENDING')) {
      expect(outcome.effect.length).toBeGreaterThan(20);
    }
  });

  it('não promete um prazo ao liberar: cada pagamento tem a sua data', () => {
    const [release] = outcomesFor('CONFIRMED');

    expect(release.effect).toContain('sem esperar a data prevista');
    expect(release.effect).not.toMatch(/D\+|liquida/i);
  });
});

describe('cartão de crédito', () => {
  it('não oferece confirmar, falhar nem expirar: o cartão já foi decidido na autorização', () => {
    // Um cartão nunca fica PENDING; mesmo que ficasse, quem decide é o emissor.
    expect(outcomesFor('PENDING', 'CREDIT_CARD')).toEqual([]);
    expect(outcomesFor('FAILED', 'CREDIT_CARD')).toEqual([]);
  });

  it('continua oferecendo a liberação do cartão aprovado, como no Pix', () => {
    expect(outcomesFor('CONFIRMED', 'CREDIT_CARD').map((o) => o.action)).toEqual(['release']);
  });

  it('o Pix continua com os três finais', () => {
    expect(outcomesFor('PENDING', 'PIX').map((o) => o.action)).toEqual([
      'confirm',
      'fail',
      'expire',
    ]);
  });

  it('mostra o final e a validade, nunca mais que isso', () => {
    const card = { last4: '4242', expMonth: 7, expYear: 2029 };

    expect(cardTailLabel(card)).toBe('•••• 4242');
    expect(cardExpiryLabel(card)).toBe('07/29');
  });

  it('traduz cada motivo de Recusa, um rótulo por código', () => {
    expect(declineLabel('insufficient_funds')).toBe('Saldo insuficiente');
    expect(declineLabel('stolen_card')).toBe('Cartão bloqueado (roubo ou perda)');
    expect(declineLabel('incorrect_cvc')).toBe('CVV incorreto');
    expect(declineLabel('expired_card')).toBe('Cartão vencido');
    expect(declineLabel('generic_decline')).toBe('Recusado pelo emissor');
  });

  it('não inventa tradução para um motivo que não é Recusa', () => {
    // O motivo de uma falha de Pix é texto livre do lojista; a tela mostra cru.
    expect(declineLabel('Falha simulada pelo console')).toBeNull();
    expect(declineLabel(undefined)).toBeNull();
  });
});

describe('link de pagamento', () => {
  it('trata ACTIVE como neutro, e não como vitória', () => {
    expect(linkTone('ACTIVE')).toBe('neutral');
    expect(linkTone('PAID')).toBe('ok');
    expect(linkTone('EXPIRED')).toBe('bad');
  });

  it('não conhece status de fora do vocabulário do link', () => {
    expect(linkTone('QUALQUER')).toBeUndefined();
  });

  it('reconhece os estados terminais', () => {
    expect(isLinkTerminal('PAID')).toBe(true);
    expect(isLinkTerminal('ACTIVE')).toBe(false);
  });

  describe('simulação', () => {
    it('exige link vivo e cobrança aberta', () => {
      expect(canSimulateLink('ACTIVE', 'OPEN')).toBe(true);
      expect(canSimulateLink('ACTIVE', 'PAID')).toBe(false);
      expect(canSimulateLink('CANCELLED', 'OPEN')).toBe(false);
    });

    it('diz por que está indisponível, em vez de sumir', () => {
      expect(linkSimulationBlocker('PAID', 'OPEN')).toContain('não aceita nova tentativa');
      expect(linkSimulationBlocker('ACTIVE', 'PAID')).toContain('não está aberta');
      expect(linkSimulationBlocker('ACTIVE', 'OPEN')).toBeNull();
    });
  });
});

describe('estorno', () => {
  it('calcula o que ainda dá para estornar', () => {
    expect(refundableAmount(10000, 3000)).toBe(7000);
    expect(refundableAmount(10000)).toBe(10000);
    expect(refundableAmount(10000, 12000)).toBe(0);
  });

  it('aceita o estorno que cabe', () => {
    expect(
      refundBlocker({ status: 'CONFIRMED', amount: 10000, totalRefunded: 0, requested: 5000 }),
    ).toBeNull();
  });

  it('aceita estornar cobrança já liberada', () => {
    expect(refundBlocker({ status: 'RELEASED', amount: 10000, requested: 10000 })).toBeNull();
  });

  it('recusa cobrança que não confirmou', () => {
    expect(refundBlocker({ status: 'PENDING', amount: 10000, requested: 100 })).toContain(
      'confirmada ou liberada',
    );
  });

  it('olha o estornável restante, e não o status', () => {
    // Estorno parcial não muda o status: o pagamento segue CONFIRMED até o
    // estornado cobrir o total.
    const blocker = refundBlocker({
      status: 'CONFIRMED',
      amount: 10000,
      totalRefunded: 10000,
      requested: 100,
    });

    expect(blocker).toContain('já foi estornada por inteiro');
  });

  it('recusa valor zerado e valor acima do restante', () => {
    expect(refundBlocker({ status: 'CONFIRMED', amount: 10000, requested: 0 })).toContain(
      'maior que zero',
    );
    expect(
      refundBlocker({ status: 'CONFIRMED', amount: 10000, totalRefunded: 6000, requested: 5000 }),
    ).toContain('passa do que ainda dá');
  });
});

describe('método na lista e no comprovante', () => {
  const base = { id: 'pay-1', amount: 10000, status: 'CONFIRMED' } as PaymentObject;

  it('diz Pix num pagamento Pix, sem linha de cartão', () => {
    expect(paymentMethodCell({ ...base, paymentMethod: 'PIX' })).toEqual({
      method: 'Pix',
      card: null,
    });
  });

  it('diz cartão de crédito, com a Bandeira e o final', () => {
    const payment: PaymentObject = {
      ...base,
      paymentMethod: 'CREDIT_CARD',
      card: { brand: 'MASTERCARD', last4: '4444', expMonth: 7, expYear: 2029 },
    };

    expect(paymentMethodCell(payment)).toEqual({
      method: 'Cartão de crédito',
      card: 'Mastercard •••• 4444',
    });
  });

  it('lê o comprovante do mesmo jeito, que só tem a Bandeira e o final', () => {
    expect(
      paymentMethodCell({ paymentMethod: 'CREDIT_CARD', card: { brand: 'VISA', last4: '4242' } }),
    ).toEqual({ method: 'Cartão de crédito', card: 'Visa •••• 4242' });
    expect(paymentMethodCell({ paymentMethod: 'PIX' })).toEqual({ method: 'Pix', card: null });
  });
});
