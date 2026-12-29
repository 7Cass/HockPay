const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** Centavos em reais, com o sinal de menos de verdade: −R$ 65,00. */
export function money(cents: number): string {
  return (cents < 0 ? '−' : '') + BRL.format(Math.abs(cents) / 100);
}
