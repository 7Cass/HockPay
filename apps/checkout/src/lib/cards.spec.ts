import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectCardBrand, passesLuhn, validateCardForm } from './cards';

/**
 * A checagem local do cartao, antes do envio. Os numeros sao os do catalogo
 * publico de Cartoes de teste (RUNBOOK), escritos aqui como literais.
 */

const valid = {
  number: '4242 4242 4242 4242',
  expiry: '12/30',
  cvc: '123',
  holderName: 'ANA RIBEIRO',
};

describe('Luhn', () => {
  it.each([
    '4242424242424242',
    '5555555555554444',
    '4000000000009995',
    '4000000000000259',
    '4111111111111111',
  ])(
    'aceita %s',
    (number) => {
      expect(passesLuhn(number)).toBe(true);
    },
  );

  it.each([
    ['um digito trocado', '4242424242424241'],
    ['curto demais', '42424242424'],
    ['com letras', '4242abcd42424242'],
  ])('recusa %s', (_label, number) => {
    expect(passesLuhn(number)).toBe(false);
  });
});

describe('Bandeira', () => {
  it('le a Bandeira do BIN: 4 e Visa, 5 e Mastercard', () => {
    expect(detectCardBrand('4242 4242 4242 4242')).toBe('VISA');
    expect(detectCardBrand('5555555555554444')).toBe('MASTERCARD');
  });

  it('nao inventa Bandeira fora das duas do catalogo', () => {
    expect(detectCardBrand('378282246310005')).toBeNull();
    expect(detectCardBrand('')).toBeNull();
  });

  it('recusa no formulario um numero sem Bandeira, mesmo valido no Luhn', () => {
    const result = validateCardForm({ ...valid, number: '378282246310005' });

    expect(result).toMatchObject({ ok: false, errors: { number: 'Número do cartão inválido.' } });
  });
});

describe('validade', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('manda o cartao no formato do card da API', () => {
    expect(validateCardForm(valid, new Date('2026-12-10T12:00:00.000Z'))).toEqual({
      ok: true,
      card: {
        number: '4242424242424242',
        expMonth: 12,
        expYear: 2030,
        cvc: '123',
        holderName: 'ANA RIBEIRO',
      },
    });
  });

  it('vale ate o fim do mes de validade', () => {
    const result = validateCardForm(
      { ...valid, expiry: '12/26' },
      new Date('2026-12-31T23:59:59.000Z'),
    );

    expect(result.ok).toBe(true);
  });

  it('vence no mes seguinte', () => {
    const result = validateCardForm(
      { ...valid, expiry: '11/26' },
      new Date('2026-12-10T12:00:00.000Z'),
    );

    expect(result).toMatchObject({ ok: false, errors: { expiry: 'Cartão vencido.' } });
  });

  it('vira o mes em UTC, como a API, e nao no fuso do comprador', () => {
    // 30/11 as 23h30 em Sao Paulo ja e 1/12 em UTC: a API recusaria 11/26.
    vi.stubEnv('TZ', 'America/Sao_Paulo');

    const result = validateCardForm(
      { ...valid, expiry: '11/26' },
      new Date('2026-12-01T02:30:00.000Z'),
    );

    expect(result).toMatchObject({ ok: false, errors: { expiry: 'Cartão vencido.' } });
  });

  it.each(['13/30', '00/30', '1230', '12/2030'])('recusa a validade %s', (expiry) => {
    const result = validateCardForm({ ...valid, expiry }, new Date('2026-12-10T12:00:00.000Z'));

    expect(result).toMatchObject({
      ok: false,
      errors: { expiry: 'Validade inválida. Use MM/AA.' },
    });
  });
});
