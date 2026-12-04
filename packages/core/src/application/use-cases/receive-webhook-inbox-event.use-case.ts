import {
  IEncryptionPort,
  IHmacSignerPort,
  IWebhookConfigRepository,
  IWebhookInboxEventRepository,
  WebhookConfigNotFoundError,
  WebhookInboxEvent,
  WebhookInboxEventObject,
} from '../..';

export interface IReceiveWebhookInboxEventInput {
  configId: string;
  payload: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
}

export interface IReceiveWebhookInboxEventOutput {
  event: WebhookInboxEventObject;
}

/**
 * How far the signed timestamp may drift from the receiver's clock, in
 * seconds. The same five minutes an integrator is told to enforce: outside it,
 * a correctly signed body is a replay and is shown as an invalid signature.
 */
export const WEBHOOK_INBOX_TIMESTAMP_TOLERANCE_SECONDS = 5 * 60;

/**
 * How many invalid-signature deliveries an inbox keeps. The route is public,
 * so anyone holding the config id can post to it; the newest ones stay for the
 * screen to show, the rest are dropped on the next write.
 */
export const WEBHOOK_INBOX_MAX_INVALID_EVENTS_PER_CONFIG = 100;

export class ReceiveWebhookInboxEventUseCase {
  constructor(
    private readonly webhookConfigRepository: IWebhookConfigRepository,
    private readonly webhookInboxEventRepository: IWebhookInboxEventRepository,
    private readonly hmacSigner: IHmacSignerPort,
    private readonly encryption: IEncryptionPort,
  ) {}

  async execute(input: IReceiveWebhookInboxEventInput): Promise<IReceiveWebhookInboxEventOutput> {
    const config = await this.webhookConfigRepository.findById(input.configId);
    // Only a config created as an inbox points here. Any other active config
    // of any store would otherwise accept events posted to this public route.
    if (!config || !config.isActive || !isInboxConfig(config.id, config.url)) {
      throw new WebhookConfigNotFoundError(input.configId);
    }

    const normalizedHeaders = normalizeHeaders(input.headers);
    const signature = normalizedHeaders['x-hockpay-signature'];
    const timestamp = Number(normalizedHeaders['x-hockpay-timestamp']);
    const plainSecret = this.encryption.decrypt(config.secret);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const signatureValid =
      Boolean(signature) &&
      Number.isFinite(timestamp) &&
      Math.abs(nowSeconds - timestamp) <= WEBHOOK_INBOX_TIMESTAMP_TOLERANCE_SECONDS &&
      this.hmacSigner.verify(plainSecret, input.payload, timestamp, signature);

    const eventType =
      typeof input.payload.type === 'string'
        ? input.payload.type
        : input.payload.test === true
          ? 'webhook.test'
          : 'unknown';
    const data =
      input.payload.data &&
      typeof input.payload.data === 'object' &&
      !Array.isArray(input.payload.data)
        ? (input.payload.data as Record<string, unknown>)
        : undefined;

    const event = WebhookInboxEvent.create({
      storeId: config.storeId,
      configId: config.id,
      eventType,
      payload: input.payload,
      // An unsigned sender does not get to store whatever headers it likes.
      requestHeaders: signatureValid ? normalizedHeaders : diagnosticHeaders(normalizedHeaders),
      requestId: normalizedHeaders['x-request-id'],
      deliveryId: normalizedHeaders['x-hockpay-webhook-id'],
      outboxEventId: typeof input.payload.id === 'string' ? input.payload.id : undefined,
      paymentId: typeof data?.id === 'string' ? data.id : undefined,
      signatureValid,
    });

    await this.webhookInboxEventRepository.save(event);
    if (!signatureValid) {
      await this.webhookInboxEventRepository.deleteInvalidBeyond(
        config.id,
        WEBHOOK_INBOX_MAX_INVALID_EVENTS_PER_CONFIG,
      );
    }

    return { event: event.toObject() };
  }
}

function isInboxConfig(configId: string, url: string): boolean {
  try {
    return new URL(url).pathname.endsWith(`/dev/webhook-inbox/${configId}`);
  } catch {
    return false;
  }
}

function normalizeHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers)
      .map(([key, value]) => [key.toLowerCase(), Array.isArray(value) ? value.join(', ') : value])
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

/** The headers that explain a delivery: the signing ones, its type and its trace id. */
function diagnosticHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([key]) => key.startsWith('x-hockpay-') || key === 'content-type' || key === 'x-request-id',
    ),
  );
}
