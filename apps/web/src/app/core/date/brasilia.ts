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

/** `30/12`, para a data que está perto o bastante para dispensar o ano. */
export function brasiliaDayMonth(value?: Date | string | null): string | null {
  return brasiliaDate(value)?.slice(0, 5) ?? null;
}

/** Se o dia de Brasília da data já chegou: hoje, ou antes. */
export function isBrasiliaTodayOrPast(value: Date | string, now = new Date()): boolean {
  return dayKey(new Date(value)) <= dayKey(now);
}

/** O dia de Brasília como `2026-12-30`, que se compara como texto. */
function dayKey(date: Date): string {
  return date.toLocaleDateString('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: BRASILIA,
  });
}
