import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { environment } from './api-contracts';
import { CURL_SAMPLE, EVENT_EXAMPLES, NODE_SAMPLE, WEBHOOK_SAMPLE } from './api-examples';

/**
 * A landing ensina a integrar, então o que ela mostra tem que ser o que a API
 * faz. `docs/EVENTS.md` nasce do catálogo do core, e um teste de lá o mantém em
 * dia: conferir com ele é conferir com o contrato.
 */

interface Envelope {
  readonly type: string;
  readonly data: Readonly<Record<string, unknown>>;
}

const EVENTS_DOC = readFileSync(findEventsDoc(), 'utf8');

describe('exemplos da API na landing', () => {
  const published = publishedEvents();

  it('lê os eventos publicados', () => {
    // Guarda contra o próprio teste: leitura errada passaria em tudo calada.
    expect(published.size).toBeGreaterThan(0);
  });

  it.each(Object.values(EVENT_EXAMPLES))('$type só mostra campo que a API manda', (example) => {
    const real = published.get(example.type);

    const strangers = Object.entries(example.data)
      .filter(([field, value]) => typeof real?.data[field] !== typeof value)
      .map(([field]) => field);

    expect(strangers).toEqual([]);
    expect(example.data.status).toBe(real?.data['status']);
  });

  it('o webhook mostra o envelope inteiro e só cabeçalho documentado', () => {
    const [head, body] = WEBHOOK_SAMPLE.split('\n\n');
    const headers = head.match(/^X-[\w-]+/gm) ?? [];
    const shown = JSON.parse(body.replace(/,\n\s+…/, '')) as Envelope;

    expect(headers).not.toEqual([]);
    expect(headers.filter((name) => !EVENTS_DOC.includes(`| \`${name}\` |`))).toEqual([]);
    expect(Object.keys(shown)).toEqual(Object.keys(published.get(shown.type) ?? {}));
  });

  it('o exemplo em Node roda até o fim, com a chave nos dois pedidos', async () => {
    const calls: { url: string; key: string | null }[] = [];
    const fetch = (url: string, init: RequestInit) => {
      calls.push({ url, key: new Headers(init.headers).get('authorization') });
      const body = { payment: { id: 'abc' }, customerCreated: true };
      return Promise.resolve({ json: () => Promise.resolve(body) });
    };
    const process = { env: { HOCKPAY_TEST_KEY: 'hk_test_x' } };

    // Rodar é o jeito de saber que nada no exemplo ficou sem definir.
    await runInNewContext(`(async () => {${NODE_SAMPLE}\n})()`, { fetch, process });

    expect(calls).toEqual([
      { url: `${environment.apiBaseUrl}/payments`, key: 'Bearer hk_test_x' },
      {
        url: `${environment.apiBaseUrl}/dev/simulate/abc/fail?reason=insufficient_funds`,
        key: 'Bearer hk_test_x',
      },
    ]);
  });

  it('cada cURL leva a chave e o endereço inteiro, e cola em qualquer terminal', () => {
    const commands = CURL_SAMPLE.split(/^curl /m).slice(1);

    expect(commands).toHaveLength(2);
    expect(CURL_SAMPLE).not.toMatch(/^\s*#/m);
    for (const command of commands) {
      expect(command).toMatch(/^-X POST \$BASE\/[\w/$]+ \\$/m);
      expect(command).toContain('-H "Authorization: Bearer $HOCKPAY_TEST_KEY"');
    }
  });
});

function findEventsDoc(): string {
  const found = ['../../docs/EVENTS.md', 'docs/EVENTS.md']
    .map((path) => join(process.cwd(), path))
    .find((path) => existsSync(path));

  if (!found) throw new Error(`nao achei docs/EVENTS.md a partir de ${process.cwd()}`);
  return found;
}

/** Todo bloco JSON do documento que é um evento inteiro, pelo tipo. */
function publishedEvents(): ReadonlyMap<string, Envelope> {
  const blocks = [...EVENTS_DOC.matchAll(/^### `[^`]+`$[\s\S]*?^```json\n([\s\S]*?)^```/gm)];
  const events = blocks.map((block) => JSON.parse(block[1]) as Partial<Envelope>);
  return new Map(events.flatMap((event) => (event.type ? [[event.type, event as Envelope]] : [])));
}
