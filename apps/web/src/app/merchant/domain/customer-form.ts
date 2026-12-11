import isEmail from 'validator/es/lib/isEmail';

/**
 * O cadastro do cliente sendo editado, como a tela o guarda: tudo texto.
 *
 * Documento e `externalId` não estão aqui de propósito. Um é a identidade do
 * cliente na loja, o outro é a chave da integração do lojista; a API recusa os
 * dois na edição, e a tela os mostra só para leitura.
 */
export interface CustomerDraft {
  readonly name: string;
  readonly email: string;
  readonly phone: string;
  readonly street: string;
  readonly number: string;
  readonly complement: string;
  readonly city: string;
  readonly state: string;
  readonly zipCode: string;
  readonly country: string;
}

export type CustomerField = keyof CustomerDraft;

export const CUSTOMER_FIELDS: readonly CustomerField[] = [
  'name',
  'email',
  'phone',
  'street',
  'number',
  'complement',
  'city',
  'state',
  'zipCode',
  'country',
];

/**
 * O que o `PATCH /customers/id/:id` recebe: ausente não muda, `null` limpa.
 */
export type CustomerChanges = Partial<Record<CustomerField, string | null>>;

/** O rascunho que abre o formulário: o que está gravado, com vazio no lugar do ausente. */
export function customerDraft(customer: Partial<Record<CustomerField, string>>): CustomerDraft {
  return {
    name: customer.name ?? '',
    email: customer.email ?? '',
    phone: customer.phone ?? '',
    street: customer.street ?? '',
    number: customer.number ?? '',
    complement: customer.complement ?? '',
    city: customer.city ?? '',
    state: customer.state ?? '',
    zipCode: customer.zipCode ?? '',
    country: customer.country ?? '',
  };
}

/*
 * As regras do `UpdateCustomerDto`, e não parecidas com elas. O CEP é a mesma
 * expressão. O e-mail é a mesma função: o `@IsEmail()` do class-validator chama
 * o `isEmail` do validator com as opções padrão, e aqui ele é chamado igual.
 */
const ZIP_CODE = /^\d{5}-?\d{3}$/;

/**
 * O que está errado em cada campo, antes de enviar. Campo vazio nunca é erro:
 * apagar é limpar, e a API aceita.
 */
export function customerErrors(draft: CustomerDraft): Partial<Record<CustomerField, string>> {
  const errors: Partial<Record<CustomerField, string>> = {};

  const email = draft.email.trim();
  if (email && !isEmail(email)) {
    errors.email = 'Confira o e-mail, como ana@exemplo.com.';
  }

  const zipCode = draft.zipCode.trim();
  if (zipCode && !ZIP_CODE.test(zipCode)) {
    errors.zipCode = 'O CEP tem 8 dígitos, como 01000-000 ou 01000000.';
  }

  return errors;
}

/**
 * Só o que mudou, e `null` no que foi apagado.
 *
 * Mandar o formulário inteiro reescreveria com o mesmo valor o que ninguém
 * tocou — e um campo que a integração preencheu entre a abertura e o Salvar
 * voltaria ao que estava na tela.
 */
export function customerChanges(
  saved: Partial<Record<CustomerField, string>>,
  draft: CustomerDraft,
): CustomerChanges {
  const changes: CustomerChanges = {};

  for (const field of CUSTOMER_FIELDS) {
    const next = draft[field].trim();
    if (next === (saved[field] ?? '')) continue;
    changes[field] = next || null;
  }

  return changes;
}
