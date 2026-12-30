/**
 * O endereço que recebe as entregas, conferido antes de ir à API.
 *
 * Quem decide é `webhook-url-policy.service.ts`, no core: https para um endereço
 * público e, com a API em desenvolvimento, http para a própria máquina. O painel
 * não sabe em que ambiente a API roda, então deixa passar os dois e traduz a
 * recusa quando ela vem.
 */
const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1'];

/** O que há de errado com o endereço, pronto para a tela, ou `null`. */
export function webhookUrlBlocker(url: string): string | null {
  if (!url) return 'Cole a URL que vai receber as entregas.';

  if (!URL.canParse(url)) return 'Essa URL não está completa. Ela começa com https://.';

  const address = new URL(url);
  const local = address.protocol === 'http:' && LOCAL_HOSTS.includes(address.hostname);
  if (address.protocol !== 'https:' && !local) {
    return 'A URL precisa ser https. Sem ele, só na sua máquina: http://localhost ou http://127.0.0.1.';
  }
  return null;
}

/** O código com que a API recusa o endereço, e o que a tela diz no lugar da frase dela. */
export const WEBHOOK_URL_REFUSED = {
  code: 'INVALID_WEBHOOK_URL',
  says: 'A API recusou essa URL. Ela entrega por https a um endereço público e, só em desenvolvimento, em http://localhost.',
} as const;
