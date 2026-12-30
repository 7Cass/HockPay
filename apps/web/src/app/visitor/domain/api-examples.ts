import { environment } from './api-contracts';

/**
 * O que a landing mostra da API: pedidos para copiar e eventos para reconhecer.
 *
 * Quem lê escreve a integração a partir daqui, então isto é contrato, não
 * ilustração. `api-examples.spec.ts` confere os eventos e a assinatura com
 * `docs/EVENTS.md`, e os comandos com o README.
 */
export const CHARGE_ID = 'pay_3f8Ka92LmQ';

/** Quanto dura uma cobrança Pix, se o pedido não disser outra coisa. */
export const CHARGE_MINUTES = 30;

/** Um CPF que passa na conferência dos dígitos: serve no cadastro e nos exemplos. */
export const TEST_DOCUMENT = '123.456.789-09';

/** Outro, para a segunda conta: um documento só abre uma. */
export const SECOND_TEST_DOCUMENT = '111.444.777-35';

/** O pedaço de cada evento que cabe na página: os outros campos viram `…`. */
export const EVENT_EXAMPLES = {
  confirmed: {
    id: 'evt_1f6b0d92',
    type: 'payment.confirmed',
    data: { id: CHARGE_ID, status: 'CONFIRMED', amount: 25000, fee: 298, netAmount: 24702 },
  },
  failed: {
    id: 'evt_5c20e7a4',
    type: 'payment.failed',
    data: { id: CHARGE_ID, status: 'FAILED', failedReason: 'insufficient_funds' },
  },
  expired: {
    id: 'evt_9d83b1f6',
    type: 'payment.expired',
    data: { id: CHARGE_ID, status: 'EXPIRED', amount: 25000 },
  },
} as const;

/** O pedido que leva a cobrança a cada final. */
export const SIMULATE_CALLS = {
  confirmed: 'POST /dev/simulate/:id/confirm',
  failed: 'POST /dev/simulate/:id/fail\n  ?reason=insufficient_funds',
  expired: 'POST /dev/simulate/:id/expire',
} as const;

/** O JSON como a API manda, com `…` onde ela manda mais campos: no evento e dentro dele. */
export function excerpt(body: object): string {
  return JSON.stringify(body, null, 2)
    .replace('\n  "data"', '\n  …\n  "data"')
    .replace(/\n {2}\}\n\}$/, ',\n    …\n  }\n}');
}

/** A mesma `Idempotency-Key` outra vez: volta a resposta gravada, com o status dela. */
export const REPLAY_CALL = `POST /payments
Idempotency-Key: order_1042`;

export const REPLAY_SAMPLE = `HTTP/1.1 201 Created
X-Idempotency-Replayed: true

${excerpt({ payment: { id: CHARGE_ID } })}`;

/** O Node mais antigo que roda tudo: quem manda é o Angular CLI, o mais exigente. */
export const NODE_NEEDED = '22.12';

const DATABASE_UP = 'docker compose -f infrastructure/docker/docker-compose.yml up -d --wait';
const TABLES_UP = 'pnpm run db:migrate';
const PROJECT_UP = 'pnpm run dev';

/**
 * Do clone à API no ar, como o README manda. Quem cola tudo e tropeça acha o erro na
 * última linha do terminal, e colar de novo não passa por cima do `.env` que já existe.
 */
export const SETUP_SAMPLE = oneAfterTheOther(
  'git clone https://github.com/7Cass/HockPay.git',
  'cd HockPay && cp .env.example .env',
  'pnpm install',
  DATABASE_UP,
  'pnpm run db:generate',
  TABLES_UP,
  PROJECT_UP,
);

/**
 * Para quem já fez tudo isso um dia, e agora está com a API fora do ar. As tabelas vão
 * junto: quem começou com o Docker fechado ainda não tem nenhuma.
 */
export const RESTART_SAMPLE = oneAfterTheOther(DATABASE_UP, TABLES_UP, PROJECT_UP);

/** Cada comando só roda se o de cima deu certo. */
function oneAfterTheOther(...commands: readonly string[]): string {
  return commands.join(' &&\n');
}

/** As portas que o projeto abre: a API, o worker, o checkout, a página, o banco e o Redis. */
export const PORTS = [3000, 3001, 3333, 4200, 5432, 6379] as const;

/** Enche uma loja nova, na conta que já existe. A senha é pedida no terminal. */
export const DEMO = { command: 'pnpm seed:demo --email', months: 'seis meses' } as const;

/** Nas telas de entrada, quando ninguém responde do outro lado. */
export const API_SILENT = `a API não respondeu. com o Docker aberto, pare o projeto com Ctrl+C e rode ${PROJECT_UP} de novo`;

/** E quando ela responde, mas quem tropeçou foi ela. */
export const API_BROKEN =
  'a API respondeu com um erro dela. o motivo está no terminal em que o projeto roda';

/** Cria quem senta na mesa. A senha é pedida no terminal. */
export const OPERATOR_SAMPLE = 'pnpm operator:create --email operador@hockpay.local --name "Mesa"';

/**
 * A única coisa que quem copia completa: os blocos seguintes se colam como estão.
 * Termina no sinal de igual, para a chave ser colada ali mesmo.
 */
export const KEY_SAMPLE = `API=${environment.apiBaseUrl}
KEY=`;

/**
 * Cada vez que se cola, uma cobrança nova: a `Idempotency-Key` leva a hora. A
 * resposta traz a imagem do QR e encheria o terminal, então fica no arquivo de
 * onde o pedido seguinte tira o id, e a tela mostra só no que deu. Sem
 * comentário: o zsh do Mac, colado na linha de comando, toma `#` por um comando.
 */
export const CHARGE_SAMPLE = `curl -sS -X POST "$API/payments" \\
  -H "Authorization: Bearer $KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order_$(date +%s)" \\
  -d '{
    "amount": 25000,
    "paymentMethod": "PIX",
    "customer": { "document": "${TEST_DOCUMENT.replace(/\D/g, '')}" }
  }' ${outcomeOf('cobranca.json')}`;

export type EndingVerb = 'confirm' | 'fail' | 'expire';

/** O motivo que os exemplos usam na recusa; sem um, a API põe o dela. */
const REASON = `?reason=${EVENT_EXAMPLES.failed.data.failedReason}`;

/** No mesmo terminal, com a mesma chave. */
export function endingSample(verb: EndingVerb): string {
  return `ID=$(node -p 'require("./cobranca.json").payment.id') &&

curl -sS -X POST "$API/dev/simulate/$ID/${verb}${verb === 'fail' ? REASON : ''}" \\
  -H "Authorization: Bearer $KEY" ${outcomeOf('final.json')}`;
}

/**
 * Guarda a resposta e imprime o código HTTP e o status, ou o motivo de não ter dado. Sem
 * resposta, quem fala é o curl, e o arquivo de uma cobrança velha não é lido no lugar dela.
 */
function outcomeOf(file: string): string {
  return `-o ${file} -w '%{http_code} ' &&
node -p 'const r = require("./${file}"); r.payment?.status ?? r.error.message'`;
}

/**
 * A conferência da assinatura, igual à de `docs/EVENTS.md`. Lá ela é testada
 * contra o serviço que assina.
 */
export const SIGNATURE_SAMPLE = `import { createHmac, timingSafeEqual } from "node:crypto";

// body: o corpo cru, antes do JSON.parse
export function isFromHockpay(headers, body) {
  const secret = process.env.HOCKPAY_WEBHOOK_SECRET;
  const sentAt = headers["x-hockpay-timestamp"];
  const hash = createHmac("sha256", secret)
    .update(secret + sentAt + body)
    .digest("hex");

  const mine = Buffer.from(\`sha256=\${hash}\`);
  const theirs = Buffer.from(headers["x-hockpay-signature"] ?? "");
  const fresh = Math.abs(Date.now() / 1000 - sentAt) < 300;
  return (
    fresh &&
    mine.length === theirs.length &&
    timingSafeEqual(mine, theirs)
  );
}`;
