/**
 * O dia de Brasília, qualquer que seja o fuso do navegador.
 *
 * Mora em `core/` porque os dois lados da aplicação precisam dele e nenhum pode
 * importar do outro: o console e a mesa o recebem cada um pela sua costura
 * (`domain/api-contracts.ts`).
 *
 * Existe por causa da data prevista da Liberação. Ela é uma virada de dia no
 * calendário de Brasília (ADR 0016), e o `DatePipe` a escreve no fuso do
 * navegador: em Manaus, a meia-noite de 30/12 vira 29/12. O pipe só aceita
 * offset fixo (`-0300`); aqui o fuso vai pelo nome.
 */
const BRASILIA = 'America/Sao_Paulo';

/** `30/12/26`, ou `null` quando não há data (ou ela não se lê). */
export function brasiliaDate(value?: Date | string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    timeZone: BRASILIA,
  });
}
