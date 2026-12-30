import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ATTEMPTS, MIN_SAMPLE, THRESHOLD, declineRate, declinedIn } from './decline-watch';
import {
  DISPUTED_AMOUNT,
  DISPUTE_FEE,
  DISPUTE_RESPONSE_DAYS,
  STATEMENTS,
  balanceAt,
} from './dispute-story';
import { CHARGE_MINUTES, OPERATOR_SAMPLE, SIMULATE_CALLS } from './api-examples';
import { BUYER_SCREENS } from './buyer-screens';
import { LINKS } from './links';
import { CARD_NET_AMOUNT, TEST_CARDS, cardAnswer } from './test-cards';

/**
 * O que a landing mostra do produto tem que ser o que ele faz. O front não
 * importa `@hockpay/core`, então aqui os números da página são conferidos com o
 * código de lá: regra que mudar no core quebra este teste.
 */

const DOMAIN = 'packages/core/src/domain';

describe('regras do produto na landing', () => {
  describe('cartões de teste', () => {
    const catalog = readRepo(`${DOMAIN}/constants/test-cards.ts`);

    it('são os do catálogo, com a mesma bandeira e o mesmo desfecho', () => {
      const real = [
        ...catalog.matchAll(
          /number: '(\d{16})',\s*brand: CardBrand\.(\w+),\s*outcome: \{ approved: (true|false)(?:, (\w+): '?(\w+)'?)? \}/g,
        ),
      ].map(([, number, brand, approved, extra, value]) => ({
        number,
        brand,
        tone: approved === 'false' ? 'bad' : extra === 'disputeAfterMs' ? 'warn' : 'ok',
        failedReason: extra === 'declineReason' ? value : undefined,
      }));
      const shown = TEST_CARDS.map(({ number, brand, tone, failedReason }) => ({
        number,
        brand: brand.toUpperCase(),
        tone,
        failedReason,
      }));

      expect(real).toHaveLength(8);
      expect(byNumber(shown)).toEqual(byNumber(real));
    });

    it('contestam a compra dois minutos depois', () => {
      expect(catalog).toContain('SCHEDULED_DISPUTE_DELAY_MS = 2 * 60 * 1000;');
    });

    it('aprovam com o líquido e o prazo da tabela de uma loja nova', () => {
      const [, percent, fixed, days] =
        /CREDIT_CARD\]: \{ feePercent: ([\d.]+), feeFixed: (\d+), releaseDays: (\d+) \}/.exec(
          readRepo(`${DOMAIN}/value-objects/commercial-terms.vo.ts`),
        ) ?? [];
      const fee = Math.round((25_000 * Number(percent)) / 100) + Number(fixed);

      expect(CARD_NET_AMOUNT).toBe(25_000 - fee);
      expect(TEST_CARDS[0].check).toContain(`${days} dias`);
    });

    it('a resposta diz o motivo quando recusa, e o líquido quando aprova', () => {
      const [approved, , declined] = TEST_CARDS.map((card) => cardAnswer(card).join('\n'));

      expect(approved).toContain('"status": "CONFIRMED"');
      expect(approved).toContain(`"netAmount": ${CARD_NET_AMOUNT}`);
      expect(declined).toContain('"status": "FAILED"');
      expect(declined).toContain('"amount": 25000');
      expect(declined).toContain('"failedReason": "insufficient_funds"');
    });
  });

  describe('disputa', () => {
    const entity = readRepo(`${DOMAIN}/entities/dispute.entity.ts`);

    it('cobra a tarifa e dá o prazo do core', () => {
      expect(DISPUTE_FEE).toBe(constant(entity, 'DISPUTE_FEE'));
      expect(DISPUTE_RESPONSE_DAYS).toBe(constant(entity, 'DISPUTE_RESPONSE_DAYS'));
    });

    it('usa os nomes que o extrato usa', () => {
      const ledger = readRepo(`${DOMAIN}/entities/transaction.entity.ts`);
      const types = Object.values(STATEMENTS).flatMap((entries) => entries.map(({ type }) => type));

      expect(types.filter((type) => !ledger.includes(`${type} = '${type}'`))).toEqual([]);
    });

    it('bloqueia o valor ao abrir, e devolve tudo menos a tarifa se a loja ganha', () => {
      const before = balanceAt('approved').available;

      expect(balanceAt('open')).toEqual({
        available: before - DISPUTED_AMOUNT - DISPUTE_FEE,
        blocked: DISPUTED_AMOUNT,
      });
      expect(balanceAt('won')).toEqual({ available: before - DISPUTE_FEE, blocked: 0 });
    });

    it('perder e não responder custam o mesmo', () => {
      expect(balanceAt('lost')).toEqual({ available: balanceAt('open').available, blocked: 0 });
      expect(balanceAt('overdue')).toEqual(balanceAt('lost'));
    });
  });

  describe('taxa de recusa', () => {
    it('julga com a amostra e o limiar do core', () => {
      const rule = readRepo(`${DOMAIN}/policies/decline-rate-rule.policy.ts`);

      expect(MIN_SAMPLE).toBe(constant(rule, 'DECLINE_RATE_MIN_SAMPLE'));
      expect(THRESHOLD).toBe(constant(rule, 'DECLINE_RATE_FLOOR') / 100);
    });

    it('cala com nove tentativas e passa do limiar com dez', () => {
      expect(declinedIn(ATTEMPTS.slice(0, 9))).toBe(6);
      expect(declineRate(ATTEMPTS.slice(0, 9))).toBeNull();
      expect(declineRate(ATTEMPTS)).toBe(70);
    });

    it('a decisão entra na trilha com os nomes de lá', () => {
      const trail = readRepo(`${DOMAIN}/entities/operator-audit-log.entity.ts`);

      expect(trail).toContain("'store.suspicion_confirmed'");
      expect(trail).toContain("'store.suspicion_dismissed'");
    });

    it('o comando que cria o operador é o do RUNBOOK, e pede senha do tamanho que a mesa diz', () => {
      expect(readRepo('docs/RUNBOOK.md')).toContain(`\n${OPERATOR_SAMPLE}\n`);
      expect(readRepo('scripts/operator-create.mjs')).toContain('MIN_PASSWORD_LENGTH = 12;');
    });
  });

  it('os pedidos que forçam cada final existem na API, com o motivo na recusa', () => {
    const api = readRepo('apps/api/src/modules/payment/dev.controller.ts');
    const actions = Object.values(SIMULATE_CALLS).map(
      (call) => /^POST \/dev\/simulate\/(:id\/\w+)/.exec(call)?.[1],
    );

    expect(actions.filter((action) => !action || !api.includes(`@Post('${action}')`))).toEqual([]);
    expect(api).toContain("@Controller('dev/simulate')");
    expect(api).toContain('?reason=insufficient_funds');
  });

  it('o QR vale o tempo que a API dá quando o pedido não diz outro', () => {
    const charge = readRepo('packages/core/src/application/use-cases/create-payment.use-case.ts');

    expect(charge).toContain(
      `input.expiresAt ?? new Date(Date.now() + ${CHARGE_MINUTES} * 60 * 1000)`,
    );
  });

  it('a foto da tela do comprador é a do checkout: se isto quebrar, fotografar de novo', () => {
    const checkout = readRepo('apps/checkout/src/components/checkout/CheckoutPage.tsx');
    const said = Object.values(BUYER_SCREENS).flatMap(({ title, text }) => [title, text]);
    const files = Object.values(BUYER_SCREENS).flatMap(({ file }) => [file, `${file}-celular`]);

    expect(said.filter((words) => !checkout.includes(words))).toEqual([]);
    expect(files.filter((file) => !readRepo(`apps/web/public/${file}.webp`))).toEqual([]);
  });

  it('sem terminal, os botões são os do link de pagamento no painel', () => {
    const panel = readRepo(
      'apps/web/src/app/merchant/pages/payment-link-detail/payment-link-detail.html',
    );
    const page = readRepo('apps/web/src/app/visitor/pages/home/home.html');
    const named = [...page.matchAll(/<b>(.+?)<\/b>/g)].map(([, label]) => label);

    expect(named).toEqual(['Simular pagamento', 'Simular falha']);
    expect(named.filter((label) => !panel.includes(label))).toEqual([]);
  });

  it('os links de documentação caem em arquivo e título que existem', () => {
    const broken = Object.values(LINKS)
      .filter((link) => link.startsWith(`${LINKS.repo}/blob/main/`))
      .filter((link) => {
        const [file, anchor] = link.slice(`${LINKS.repo}/blob/main/`.length).split('#');
        return anchor
          ? !anchorsOf(readRepo(file)).includes(decodeURIComponent(anchor))
          : !readRepo(file);
      });

    expect(broken).toEqual([]);
  });
});

function readRepo(file: string): string {
  const found = ['../..', '.']
    .map((root) => join(process.cwd(), root, file))
    .find((path) => existsSync(path));

  if (!found) throw new Error(`nao achei ${file} a partir de ${process.cwd()}`);
  return readFileSync(found, 'utf8');
}

function constant(source: string, name: string): number {
  const value = new RegExp(`export const ${name} = ([\\d_]+);`).exec(source)?.[1];
  if (!value) throw new Error(`nao achei ${name}`);
  return Number(value.replaceAll('_', ''));
}

function byNumber<T extends { readonly number: string }>(cards: readonly T[]): readonly T[] {
  return [...cards].sort((a, b) => a.number.localeCompare(b.number));
}

/** A âncora que o GitHub dá a cada título. */
function anchorsOf(markdown: string): readonly string[] {
  return [...markdown.matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N} -]/gu, '')
      .replaceAll(' ', '-'),
  );
}
