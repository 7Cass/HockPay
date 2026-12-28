import { COMMERCIAL_TERMS_METHODS, CommercialTerms, MethodTerms } from './commercial-terms.vo';

// Apoio de teste da Condicao comercial (nao entra no build: o tsup parte do
// index.ts e nada de producao importa este arquivo).

/** A mesma linha em todo metodo, para o teste que nao e sobre a diferenca. */
export function sameTerms(line: MethodTerms): CommercialTerms {
  return Object.fromEntries(
    COMMERCIAL_TERMS_METHODS.map((method) => [method, { ...line }]),
  ) as CommercialTerms;
}
