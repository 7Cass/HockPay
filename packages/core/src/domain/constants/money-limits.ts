/**
 * Teto de qualquer valor em centavos que vira coluna de dinheiro.
 *
 * `Payment.amount`, `Product.price`, os `unitPrice`/`totalPrice` dos itens e
 * os saldos sao `Int` no schema (int4 no Postgres). Um teto acima disso passa
 * na validacao e estoura na gravacao como 500, entao o teto anunciado e o
 * proprio limite do int4: R$ 21.474.836,47.
 */
export const MAX_AMOUNT_CENTS = 2_147_483_647;

export const MAX_AMOUNT_LABEL = '21,474,836.47 BRL';
