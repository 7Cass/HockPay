import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent } from 'undici';
import {
  IWebhookSenderPort,
  WebhookResponse,
  WebhookResolvedAddress,
  WebhookUrlPolicyOptions,
  WebhookUrlPolicyResult,
  validateWebhookResolvedAddress,
  validateWebhookUrl,
} from '@hockpay/core';

type PreparedWebhookTarget =
  | { valid: false; result: WebhookUrlPolicyResult }
  | {
      valid: true;
      requestUrl: string;
      serverName: string;
      hostHeader: string;
    };

type WebhookHttpLogger = {
  debug(message: string): void;
  warn(message: string): void;
  error(message: string): void;
};

export interface WebhookHttpClientOptions {
  timeoutMs?: number;
  logger?: WebhookHttpLogger;
  webhookUrlPolicyOptions?: WebhookUrlPolicyOptions;
  dnsLookup?: WebhookDnsLookup;
  maxRedirects?: number;
}

type WebhookDnsLookup = (hostname: string) => Promise<WebhookResolvedAddress[]>;

const DEFAULT_MAX_REDIRECTS = 5;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
/**
 * Teto do corpo de resposta lido do lojista. O corpo so serve de diagnostico
 * (vai para `WebhookLog.responseBody`); ler mais que isso so gasta memoria e
 * deixa um destino hostil segurar o slot mandando megabytes.
 */
export const MAX_WEBHOOK_RESPONSE_BODY_BYTES = 64 * 1024;
const TRUNCATED_BODY_SUFFIX = '...[truncated]';

type FetchedWebhookResponse = {
  status: number;
  /** Presente so em redirect com `Location`; o corpo do hop e descartado. */
  location: string | null;
  body: string;
};

/**
 * Prazo unico de uma entrega: DNS, conexao, headers, corpo e todos os hops de
 * redirect correm contra o mesmo relogio. O `fetch` resolve quando chegam os
 * headers, entao um timer que termina ali deixa o corpo sem prazo nenhum -- e
 * um destino que goteja um byte a cada poucos segundos seguraria o slot do
 * worker para sempre.
 */
class DeliveryDeadline {
  private readonly controller = new AbortController();
  private readonly expired: Promise<never>;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(timeoutMs: number) {
    this.expired = new Promise<never>((_, reject) => {
      this.timer = setTimeout(() => {
        const error = new Error(`Webhook delivery timed out after ${timeoutMs} ms`);
        this.controller.abort(error);
        reject(error);
      }, timeoutMs);
    });
    // Sem isso o prazo vencido depois de um `race` ja resolvido vira rejeicao
    // nao tratada.
    this.expired.catch(() => undefined);
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  race<T>(operation: Promise<T>): Promise<T> {
    return Promise.race([operation, this.expired]);
  }

  clear(): void {
    clearTimeout(this.timer);
  }
}

/**
 * Implementation of IWebhookSenderPort using native fetch.
 */
export class WebhookHttpClientService implements IWebhookSenderPort {
  private readonly timeoutMs: number;
  private readonly logger?: WebhookHttpLogger;
  private readonly webhookUrlPolicyOptions: WebhookUrlPolicyOptions;
  private readonly dnsLookup: WebhookDnsLookup;
  private readonly maxRedirects: number;

  constructor(options: WebhookHttpClientOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.logger = options.logger;
    this.webhookUrlPolicyOptions = options.webhookUrlPolicyOptions ?? {};
    this.dnsLookup =
      options.dnsLookup ?? ((hostname) => lookup(hostname, { all: true, verbatim: true }));
    this.maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  }

  async send(
    url: string,
    payload: Record<string, unknown>,
    headers: Record<string, string>,
  ): Promise<WebhookResponse> {
    const deadline = new DeliveryDeadline(this.timeoutMs);
    try {
      return await this.sendWithManualRedirects(url, payload, headers, deadline);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.logger?.error(`Failed to send webhook to ${url}: ${errorMessage}`);

      return {
        statusCode: 0,
        body: errorMessage,
        success: false,
        failureKind: 'transport',
      };
    } finally {
      deadline.clear();
    }
  }

  private async sendWithManualRedirects(
    initialUrl: string,
    payload: Record<string, unknown>,
    headers: Record<string, string>,
    deadline: DeliveryDeadline,
  ): Promise<WebhookResponse> {
    let currentUrl = initialUrl;

    for (let redirects = 0; redirects <= this.maxRedirects; redirects += 1) {
      const prepared = await this.prepareTarget(currentUrl, deadline);
      if (!prepared.valid) {
        return this.blockedResponse(currentUrl, prepared.result);
      }

      const response = await this.fetchOnce(prepared, payload, headers, deadline);

      if (!REDIRECT_STATUS_CODES.has(response.status)) {
        return this.responseFromFetchResult(currentUrl, response);
      }

      const location = response.location;
      if (!location) {
        this.logger?.warn(
          `Webhook redirect ${response.status} for ${currentUrl} did not include Location`,
        );

        return {
          statusCode: response.status,
          body: response.body,
          success: false,
          failureKind: 'response',
        };
      }

      if (redirects === this.maxRedirects) {
        const message = 'Webhook redirect limit exceeded.';
        this.logger?.warn(`Blocked webhook target ${currentUrl}: ${message}`);

        return {
          statusCode: 0,
          body: message,
          success: false,
          failureKind: 'response',
        };
      }

      currentUrl = new URL(location, currentUrl).toString();
    }

    return {
      statusCode: 0,
      body: 'Webhook redirect limit exceeded.',
      success: false,
      failureKind: 'response',
    };
  }

  private async prepareTarget(
    url: string,
    deadline: DeliveryDeadline,
  ): Promise<PreparedWebhookTarget> {
    const policyResult = validateWebhookUrl(url, this.webhookUrlPolicyOptions);
    if (!policyResult.valid) {
      return { valid: false, result: policyResult };
    }

    const parsed = new URL(url);
    if (isExplicitLocalHttpTarget(parsed, this.webhookUrlPolicyOptions)) {
      return this.directTarget(parsed);
    }

    if (isIP(parsed.hostname)) {
      const ipPolicy = validateWebhookResolvedAddress({
        address: parsed.hostname,
      });
      if (!ipPolicy.valid) {
        return { valid: false, result: ipPolicy };
      }

      return this.directTarget(parsed);
    }

    const firstLookup = await this.resolvePublicAddresses(parsed.hostname, deadline);
    if (!firstLookup.valid) {
      return { valid: false, result: firstLookup.result };
    }

    const secondLookup = await this.resolvePublicAddresses(parsed.hostname, deadline);
    if (!secondLookup.valid) {
      return { valid: false, result: secondLookup.result };
    }

    if (!sameResolvedAddresses(firstLookup.addresses, secondLookup.addresses)) {
      return {
        valid: false,
        result: {
          valid: false,
          message: 'Webhook URL resolved to a different address before connect.',
        },
      };
    }

    const pinnedAddress = firstLookup.addresses[0];
    if (!pinnedAddress) {
      return {
        valid: false,
        result: {
          valid: false,
          message: 'Webhook URL hostname did not resolve.',
        },
      };
    }

    return {
      valid: true,
      requestUrl: rewriteUrlHostToIp(parsed, pinnedAddress.address),
      serverName: parsed.hostname,
      hostHeader: parsed.host,
    };
  }

  private directTarget(parsed: URL): PreparedWebhookTarget {
    return {
      valid: true,
      requestUrl: parsed.toString(),
      serverName: parsed.hostname,
      hostHeader: parsed.host,
    };
  }

  private async resolvePublicAddresses(
    hostname: string,
    deadline: DeliveryDeadline,
  ): Promise<
    | { valid: true; addresses: WebhookResolvedAddress[] }
    | { valid: false; result: WebhookUrlPolicyResult }
  > {
    const resolvedAddresses = await deadline.race(this.dnsLookup(hostname));
    if (resolvedAddresses.length === 0) {
      return {
        valid: false,
        result: {
          valid: false,
          message: 'Webhook URL hostname did not resolve.',
        },
      };
    }

    for (const resolvedAddress of resolvedAddresses) {
      const resolvedPolicyResult = validateWebhookResolvedAddress(resolvedAddress);
      if (!resolvedPolicyResult.valid) {
        return { valid: false, result: resolvedPolicyResult };
      }
    }

    return { valid: true, addresses: resolvedAddresses };
  }

  private async fetchOnce(
    target: Extract<PreparedWebhookTarget, { valid: true }>,
    payload: Record<string, unknown>,
    headers: Record<string, string>,
    deadline: DeliveryDeadline,
  ): Promise<FetchedWebhookResponse> {
    const requestUrl = new URL(target.requestUrl);
    const dispatcher =
      requestUrl.protocol === 'https:'
        ? new Agent({
            connect: { servername: target.serverName },
            headersTimeout: this.timeoutMs,
            bodyTimeout: this.timeoutMs,
          })
        : undefined;

    try {
      const response = await deadline.race(
        fetch(target.requestUrl, {
          method: 'POST',
          headers: {
            ...headers,
            Host: target.hostHeader,
          },
          body: JSON.stringify(payload),
          redirect: 'manual',
          signal: deadline.signal,
          ...(dispatcher ? { dispatcher } : {}),
        } as RequestInit),
      );

      const location = REDIRECT_STATUS_CODES.has(response.status)
        ? response.headers.get('location')
        : null;
      if (location) {
        // O corpo de um hop intermediario nao interessa: descarta sem ler.
        void response.body?.cancel().catch(() => undefined);
        return { status: response.status, location, body: '' };
      }

      // O corpo e lido aqui dentro, com o prazo ainda armado e antes de soltar o
      // dispatcher -- fechar o Agent com o corpo pendente espera a request
      // terminar, e um corpo que nunca termina pendura o slot.
      const body = await readBoundedBody(response, deadline);
      return { status: response.status, location: null, body };
    } finally {
      // `destroy`, nao `close`: `close` espera as requests em voo, que e
      // justamente o que pode nunca acabar.
      await dispatcher?.destroy().catch(() => undefined);
    }
  }

  private responseFromFetchResult(url: string, response: FetchedWebhookResponse): WebhookResponse {
    const body = response.body;

    if (response.status >= 200 && response.status < 300) {
      this.logger?.debug(`Webhook sent successfully to ${url}`);
      return {
        statusCode: response.status,
        body,
        success: true,
      };
    }

    this.logger?.warn(`Webhook returned ${response.status} for ${url}: ${body}`);
    return {
      statusCode: response.status,
      body,
      success: false,
      failureKind: 'response',
    };
  }

  private blockedResponse(url: string, policyResult: WebhookUrlPolicyResult): WebhookResponse {
    const message = policyResult.message ?? 'Webhook URL is not allowed';
    this.logger?.warn(`Blocked webhook target ${url}: ${message}`);

    return {
      statusCode: 0,
      body: message,
      success: false,
      failureKind: 'blocked',
    };
  }
}

/**
 * Le no maximo `MAX_WEBHOOK_RESPONSE_BODY_BYTES` do corpo, cada leitura contra o
 * prazo da entrega, e cancela o resto.
 */
async function readBoundedBody(response: Response, deadline: DeliveryDeadline): Promise<string> {
  if (!response.body) return '';

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  let truncated = false;

  try {
    for (;;) {
      const { done, value } = await deadline.race(reader.read());
      if (done) break;

      const remaining = MAX_WEBHOOK_RESPONSE_BODY_BYTES - received;
      if (value.byteLength > remaining) {
        text += decoder.decode(value.subarray(0, remaining), { stream: true });
        truncated = true;
        break;
      }

      received += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    // Nao espera: num corpo pendurado o cancelamento so precisa soltar o socket.
    void reader.cancel().catch(() => undefined);
  }

  text += decoder.decode();
  return truncated ? `${text}${TRUNCATED_BODY_SUFFIX}` : text;
}

function sameResolvedAddresses(
  first: WebhookResolvedAddress[],
  second: WebhookResolvedAddress[],
): boolean {
  const firstSet = new Set(first.map((entry) => `${entry.family ?? ''}:${entry.address}`));
  const secondSet = new Set(second.map((entry) => `${entry.family ?? ''}:${entry.address}`));
  if (firstSet.size !== secondSet.size) {
    return false;
  }
  for (const value of firstSet) {
    if (!secondSet.has(value)) {
      return false;
    }
  }
  return true;
}

function rewriteUrlHostToIp(parsed: URL, address: string): string {
  const rewritten = new URL(parsed.toString());
  rewritten.hostname = isIP(address) === 6 ? `[${address}]` : address;
  return rewritten.toString();
}

function isExplicitLocalHttpTarget(parsed: URL, options: WebhookUrlPolicyOptions): boolean {
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');

  return (
    parsed.protocol === 'http:' &&
    options.allowLocalHttp === true &&
    (hostname === 'localhost' || hostname === '127.0.0.1')
  );
}
