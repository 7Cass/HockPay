import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { environment } from './api-contracts';
import {
  CHARGE_SAMPLE,
  DEMO,
  EVENT_EXAMPLES,
  KEY_SAMPLE,
  NODE_NEEDED,
  PORTS,
  RESTART_SAMPLE,
  SETUP_SAMPLE,
  SIGNATURE_SAMPLE,
  endingSample,
} from './api-examples';

/**
 * A landing ensina a integrar, então o que ela mostra tem que ser o que a API
 * faz. `docs/EVENTS.md` nasce do catálogo do core, e um teste de lá o mantém em
 * dia: conferir com ele é conferir com o contrato.
 */

interface Envelope {
  readonly type: string;
  readonly data: Readonly<Record<string, unknown>>;
}

const EVENTS_DOC = readRepo('docs/EVENTS.md');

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

  it('a conferência da assinatura é a que o documento publica', () => {
    expect(EVENTS_DOC).toContain(`\`\`\`js\n${SIGNATURE_SAMPLE}\n\`\`\``);
  });

  it('para subir o projeto, o README manda o mesmo, na mesma ordem', () => {
    const quickStart = /## Quick Start[\s\S]*?```bash\n([\s\S]*?)```/.exec(
      readRepo('README.md'),
    )?.[1];
    const commands = quickStart?.split('\n').map((line) => line.replace(/\s+#.*/, ''));

    // As duas primeiras linhas são o clone e o .env, que o README conta em prosa.
    expect(SETUP_SAMPLE.split(' &&\n').slice(2)).toEqual(commands?.filter(Boolean));
  });

  it('o Node que a página pede é o que o mais exigente dos projetos aceita', () => {
    const { engines } = JSON.parse(
      readFileSync(join(process.cwd(), 'node_modules/@angular/cli/package.json'), 'utf8'),
    ) as { engines: { node: string } };

    expect(engines.node.split(' || ')).toContain(`^${NODE_NEEDED}.0`);
    expect(readRepo('README.md')).toContain(`Node.js ${NODE_NEEDED} or newer`);
  });

  it('as portas que a página manda liberar são as que o projeto abre', () => {
    const processes = readRepo('docs/RUNBOOK.md') + readRepo('apps/worker/src/main.ts');
    const database = readRepo('infrastructure/docker/docker-compose.yml');

    const opened = (port: number) =>
      processes.includes(`localhost:${port}`) ||
      processes.includes(`PORT ?? ${port}`) ||
      database.includes(`127.0.0.1:${port}}`);
    expect(PORTS.filter((port) => !opened(port))).toEqual([]);
  });

  it('o comando que enche uma loja existe, e conta os meses que a página promete', () => {
    const { scripts } = JSON.parse(readRepo('package.json')) as {
      scripts: Readonly<Record<string, string>>;
    };
    const [, script] = DEMO.command.split(' ');

    expect(Object.keys(scripts)).toContain(script);
    expect(readRepo('scripts/seed-merchant-demo.mjs')).toContain("months: '6'");
    expect(DEMO.months).toBe('seis meses');
  });

  it('para subir de novo, bastam comandos que a primeira vez já usou', () => {
    const first = SETUP_SAMPLE.split(' &&\n');

    expect(RESTART_SAMPLE.split(' &&\n').filter((line) => !first.includes(line))).toEqual([]);
  });

  // O `pnpm run dev` colado de novo não termina: o erro do meio sumiria acima da saída dele.
  it.each([
    ['do clone', SETUP_SAMPLE],
    ['de novo', RESTART_SAMPLE],
  ])('para subir %s, o que falha segura o que vem depois', async (_name, sample) => {
    const ran = async (broken: string) => {
      // Cada comando só diz o próprio nome, e o que está quebrado falha.
      const pretend = ['git', 'cd', 'cp', 'pnpm', 'docker']
        .map((name) => `${name}() { echo "${name} $*"; [[ "${name} $*" != *"${broken}"* ]]; }`)
        .join('\n');
      const run = promisify(execFile)('bash', ['-c', `${pretend}\n${sample}`]);
      const { stdout } = await run.catch((error: { stdout: string }) => error);
      return stdout;
    };

    expect(await ran('nada quebrado')).toContain('pnpm run dev');
    expect(await ran('docker compose')).not.toContain('pnpm run d');
  });

  describe('colados num terminal, com a chave de quem lê', () => {
    /** Cola os blocos em ordem e devolve o que a API recebeu e o que a tela mostrou. */
    async function paste(
      blocks: readonly string[],
      answer: (path: string) => { status: number; body: object },
    ) {
      const calls: string[] = [];
      const keys: string[] = [];
      const api = createServer((request, response) => {
        calls.push(`${request.method} ${request.url} ${request.headers.authorization}`);
        keys.push(String(request.headers['idempotency-key'] ?? ''));
        const { status, body } = answer(request.url ?? '');
        response.writeHead(status).end(JSON.stringify(body));
      });
      await new Promise<void>((ready) => api.listen(0, '127.0.0.1', ready));
      const address = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
      const folder = mkdtempSync(join(tmpdir(), 'hockpay-lp-'));

      try {
        // A chave se cola onde o primeiro bloco termina.
        const typed = [`${KEY_SAMPLE}hk_test_x`, ...blocks]
          .join('\n')
          .replace(environment.apiBaseUrl, address);
        const { stdout } = await promisify(execFile)('bash', ['-e', '-c', typed], { cwd: folder });
        return { calls, keys, printed: stdout.trim().split('\n') };
      } finally {
        api.close();
        rmSync(folder, { recursive: true });
      }
    }

    it.each([
      ['confirm', 'CONFIRMED', ''],
      ['fail', 'FAILED', '?reason=insufficient_funds'],
      ['expire', 'EXPIRED', ''],
    ] as const)('a cobrança termina em %s, e a tela mostra só isso', async (verb, status, why) => {
      const { calls, keys, printed } = await paste([CHARGE_SAMPLE, endingSample(verb)], (path) =>
        path === '/payments'
          ? {
              status: 201,
              body: { payment: { id: 'abc', status: 'PENDING', pixQrCode: 'data:…' } },
            }
          : { status: 200, body: { payment: { id: 'abc', status } } },
      );

      expect(calls).toEqual([
        'POST /payments Bearer hk_test_x',
        `POST /dev/simulate/abc/${verb}${why} Bearer hk_test_x`,
      ]);
      // Cada vez que se cola é outra cobrança: chave fixa devolveria a de antes, já terminada.
      expect(keys[0]).toMatch(/^order_\d{10}$/);
      expect(printed).toEqual(['201 PENDING', `200 ${status}`]);
    });

    it('com a chave errada, a tela diz o motivo', async () => {
      const { printed } = await paste([CHARGE_SAMPLE], () => ({
        status: 401,
        body: { error: { code: 'UNAUTHORIZED', message: 'Invalid API key' } },
      }));

      expect(printed).toEqual(['401 Invalid API key']);
    });
  });

  it('nenhum bloco de terminal leva comentário, que o zsh do Mac toma por comando', () => {
    const typed = [SETUP_SAMPLE, RESTART_SAMPLE, KEY_SAMPLE, CHARGE_SAMPLE, endingSample('fail')];
    for (const sample of typed) {
      expect(sample).not.toMatch(/^\s*#/m);
    }
  });
});

function readRepo(file: string): string {
  const found = ['../..', '.']
    .map((root) => join(process.cwd(), root, file))
    .find((path) => existsSync(path));

  if (!found) throw new Error(`nao achei ${file} a partir de ${process.cwd()}`);
  return readFileSync(found, 'utf8');
}

/** Todo bloco JSON do documento que é um evento inteiro, pelo tipo. */
function publishedEvents(): ReadonlyMap<string, Envelope> {
  const blocks = [...EVENTS_DOC.matchAll(/^### `[^`]+`$[\s\S]*?^```json\n([\s\S]*?)^```/gm)];
  const events = blocks.map((block) => JSON.parse(block[1]) as Partial<Envelope>);
  return new Map(events.flatMap((event) => (event.type ? [[event.type, event as Envelope]] : [])));
}
