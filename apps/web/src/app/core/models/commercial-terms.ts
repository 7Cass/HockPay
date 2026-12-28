import type { PaymentMethod } from './payment-method';

/**
 * A Condição comercial de uma loja, como a API a devolve: uma linha por método.
 *
 * Mora em `core/` porque o lojista a lê e a mesa a muda, e as duas mostram as
 * mesmas linhas, na mesma ordem.
 */

/**
 * Os métodos que têm linha na condição, na ordem em que aparecem. Um método
 * novo é mais uma entrada aqui: o formulário da mesa, a Trilha e o Settings do
 * lojista percorrem esta lista.
 */
export const COMMERCIAL_TERMS_METHODS = [
  'PIX',
  'CREDIT_CARD',
] as const satisfies readonly PaymentMethod[];

export type CommercialTermsMethod = (typeof COMMERCIAL_TERMS_METHODS)[number];

/** A linha de um método: taxa percentual, taxa fixa em centavos e prazo em dias. */
export interface MethodTerms {
  feePercent: number;
  feeFixed: number;
  releaseDays: number;
}

export type CommercialTerms = Record<CommercialTermsMethod, MethodTerms>;
