import {
  cardBrandLabel,
  cardExpiryLabel,
  cardTailLabel,
  canSimulateLink,
  declineLabel,
  isLinkTerminal,
  linkSimulationBlocker,
  linkTone,
  outcomesFor,
  paymentMethodLabel,
  refundBlocker,
  refundableAmount,
} from './charge-outcomes';

describe('desfechos de uma cobrança', () => {
  it('oferece os três finais de uma cobrança viva', () => {
    expect(outcomesFor('PENDING').map((o) => o.action)).toEqual(['confirm', 'fail', 'expire']);
  });

  it('oferece só a liberação depois de confirmada', () => {
    // É o que o settlement faria sozinho em D+30.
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

  it('nomeia o método do pagamento', () => {
    expect(paymentMethodLabel('PIX')).toBe('Pix');
    expect(paymentMethodLabel('CREDIT_CARD')).toBe('Cartão de crédito');
    // Pagamento de antes do campo existir era Pix: a API só aceitava Pix.
    expect(paymentMethodLabel(undefined)).toBe('Pix');
  });

  it('mostra a Bandeira, o final e a validade, nunca mais que isso', () => {
    const card = { brand: 'VISA', last4: '4242', expMonth: 7, expYear: 2029 };

    expect(cardBrandLabel(card.brand)).toBe('Visa');
    expect(cardBrandLabel('MASTERCARD')).toBe('Mastercard');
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

  it('aceita estornar cobrança já liquidada', () => {
    expect(refundBlocker({ status: 'RELEASED', amount: 10000, requested: 10000 })).toBeNull();
  });

  it('recusa cobrança que não confirmou', () => {
    expect(refundBlocker({ status: 'PENDING', amount: 10000, requested: 100 })).toContain(
      'confirmada ou liquidada',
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
