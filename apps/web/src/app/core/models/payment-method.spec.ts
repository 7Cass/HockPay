import { cardBrandLabel, cardLabel, paymentMethodLabel } from './payment-method';

describe('método do pagamento', () => {
  it('nomeia o método, com as mesmas palavras no console e na mesa', () => {
    expect(paymentMethodLabel('PIX')).toBe('Pix');
    expect(paymentMethodLabel('CREDIT_CARD')).toBe('Cartão de crédito');
    // Pagamento de antes do campo existir era Pix: a API só aceitava Pix.
    expect(paymentMethodLabel(undefined)).toBe('Pix');
  });

  it('mostra um método que ainda não conhece pelo próprio código', () => {
    expect(paymentMethodLabel('WALLET')).toBe('WALLET');
  });

  it('nomeia a Bandeira e mostra o cartão só pelo final', () => {
    expect(cardBrandLabel('VISA')).toBe('Visa');
    expect(cardBrandLabel('MASTERCARD')).toBe('Mastercard');
    expect(cardBrandLabel(undefined)).toBe('—');
    expect(cardLabel({ brand: 'MASTERCARD', last4: '4444' })).toBe('Mastercard •••• 4444');
  });
});
