/**
 * Os oito Cartões de teste, como a landing os conta.
 *
 * O catálogo é do core, que o front não importa. `product-rules.spec.ts` confere
 * número, Bandeira e desfecho com ele: cartão que mudar lá quebra o teste aqui.
 */
export interface TestCard {
  readonly number: string;
  readonly brand: 'Visa' | 'Mastercard';
  readonly tone: 'ok' | 'bad' | 'warn';
  /** O que o cartão faz, escrito na borda dele. */
  readonly label: string;
  /** O que conferir na sua aplicação quando ele passa. */
  readonly check: string;
  /** Só nos que recusam: o motivo que a API devolve. */
  readonly failedReason?: string;
}

export const TEST_CARDS: readonly TestCard[] = [
  {
    number: '4242424242424242',
    brand: 'Visa',
    tone: 'ok',
    label: 'Aprova, Visa',
    check: 'Aprova na hora. O líquido entra a receber e fica disponível em 30 dias.',
  },
  {
    number: '5555555555554444',
    brand: 'Mastercard',
    tone: 'ok',
    label: 'Aprova, Mastercard',
    check: 'Aprova igual, com outra bandeira. Confira o que o seu recibo mostra.',
  },
  {
    number: '4000000000009995',
    brand: 'Visa',
    tone: 'bad',
    label: 'Saldo insuficiente',
    failedReason: 'insufficient_funds',
    check: 'Ofereça outro cartão ou o Pix, sem esvaziar o carrinho.',
  },
  {
    number: '4000000000009979',
    brand: 'Visa',
    tone: 'bad',
    label: 'Roubo ou perda',
    failedReason: 'stolen_card',
    check: 'Tentar de novo não resolve. Peça outro cartão.',
  },
  {
    number: '4000000000000127',
    brand: 'Visa',
    tone: 'bad',
    label: 'CVV incorreto',
    failedReason: 'incorrect_cvc',
    check: 'Deixe corrigir só o código, sem digitar o resto outra vez.',
  },
  {
    number: '4000000000000069',
    brand: 'Visa',
    tone: 'bad',
    label: 'Cartão vencido',
    failedReason: 'expired_card',
    check: 'Aponte o campo da validade, em vez de um erro genérico.',
  },
  {
    number: '4000000000000002',
    brand: 'Visa',
    tone: 'bad',
    label: 'Recusado pelo emissor',
    failedReason: 'generic_decline',
    check: 'O banco não diz por quê. Sua tela precisa funcionar assim mesmo.',
  },
  {
    number: '4000000000000259',
    brand: 'Visa',
    tone: 'warn',
    label: 'Aprova e vira disputa',
    check: 'Aprova agora. Dois minutos depois, o comprador contesta a compra.',
  },
];

/** O líquido de R$ 250,00 no cartão: 3,99% mais R$ 0,39, a tabela de uma loja nova. */
export const CARD_NET_AMOUNT = 23_963;

/** A resposta do `POST /payments` de R$ 250,00 com o cartão, em linhas. */
export function cardAnswer(card: TestCard): readonly string[] {
  return [
    '{',
    '  "payment": {',
    `    "status": "${card.failedReason ? 'FAILED' : 'CONFIRMED'}",`,
    '    "amount": 25000,',
    card.failedReason
      ? `    "failedReason": "${card.failedReason}",`
      : `    "netAmount": ${CARD_NET_AMOUNT},`,
    `    "card": { "last4": "${card.number.slice(-4)}", … },`,
    card.tone === 'warn' ? '    "dispute": null, …' : '    …',
    '  }',
    '}',
  ];
}
