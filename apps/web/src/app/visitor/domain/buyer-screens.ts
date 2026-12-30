/**
 * A tela em que o comprador termina, no checkout hospedado. São fotografias da
 * página de verdade, cada uma numa versão para tela larga e outra para celular.
 * `product-rules.spec.ts` confere que ela ainda diz isto: se mudar, fotografar de novo.
 */
export interface BuyerScreen {
  /** O arquivo em `public/`, sem a extensão. */
  readonly file: string;
  /** A altura da versão de celular, que muda com o tamanho do texto. */
  readonly tall: number;
  readonly title: string;
  readonly text: string;
}

export const BUYER_SCREENS = {
  confirmed: {
    file: 'checkout-confirmado',
    tall: 427,
    title: 'Pagamento Confirmado!',
    text: 'Pagamento simulado registrado. Nenhum e-mail ou Pix real é enviado.',
  },
  failed: {
    file: 'checkout-falhou',
    tall: 395,
    title: 'Pagamento Falhou',
    text: 'Houve um problema com o pagamento. Por favor, tente novamente.',
  },
  expired: {
    file: 'checkout-expirado',
    tall: 371,
    title: 'Pagamento Expirado',
    text: 'O tempo para pagamento esgotou. Por favor, tente novamente.',
  },
} as const satisfies Record<string, BuyerScreen>;
