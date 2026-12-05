import { assertKnownEventType, eventContractVersion } from '../constants/event-catalog';
import { Environment } from '../value-objects/environment.vo';

/**
 * OutboxEvent Status Enum
 */
export enum OutboxEventStatus {
  PENDING = 'PENDING',
  DISPATCHED = 'DISPATCHED',
  PROCESSED = 'PROCESSED',
  FAILED = 'FAILED',
}

/**
 * Domain Entity: OutboxEvent
 *
 * Represents an event in the outbox pattern for reliable event delivery.
 * Used for webhook notifications and other async operations.
 */
export class OutboxEvent {
  private readonly _id: string;
  private readonly _aggregateType: string;
  private readonly _aggregateId: string;
  private readonly _eventType: string;
  private readonly _version: number;
  private readonly _requestId?: string;
  private readonly _payload: Record<string, unknown>;
  private _status: OutboxEventStatus;
  private _processedAt?: Date;
  private _retryCount: number;
  private readonly _maxRetries: number;
  private _nextRetryAt?: Date;
  private _errorMessage?: string;
  private readonly _createdAt: Date;

  private constructor(props: OutboxEventProps) {
    this._id = props.id;
    this._aggregateType = props.aggregateType;
    this._aggregateId = props.aggregateId;
    this._eventType = props.eventType;
    this._version = props.version;
    this._requestId = props.requestId;
    this._payload = props.payload;
    this._status = props.status;
    this._processedAt = props.processedAt;
    this._retryCount = props.retryCount;
    this._maxRetries = props.maxRetries;
    this._nextRetryAt = props.nextRetryAt;
    this._errorMessage = props.errorMessage;
    this._createdAt = props.createdAt;
  }

  /**
   * Factory method to create a new OutboxEvent.
   */
  static create(props: CreateOutboxEventProps): OutboxEvent {
    // Um tipo fora do catalogo e bug de programacao: falha aqui, na producao
    // do evento, e nao la na frente com um webhook sem versao e sem doc.
    assertKnownEventType(props.eventType);
    const payload = {
      ...props.payload,
      ...(props.storeId ? { storeId: props.storeId } : {}),
      environment: props.environment,
    };

    return new OutboxEvent({
      id: crypto.randomUUID(),
      aggregateType: props.aggregateType,
      aggregateId: props.aggregateId,
      eventType: props.eventType,
      // A versao e congelada na producao, nao lida na entrega: um evento
      // reentregue da DLQ meses depois replica o contrato sob o qual nasceu.
      version: eventContractVersion(props.eventType),
      requestId: props.requestId,
      payload,
      status: OutboxEventStatus.PENDING,
      retryCount: 0,
      maxRetries: props.maxRetries ?? 5,
      nextRetryAt: new Date(),
      createdAt: new Date(),
    });
  }

  /**
   * Factory method to reconstitute from persistence.
   */
  static reconstitute(props: OutboxEventProps): OutboxEvent {
    return new OutboxEvent(props);
  }

  // Getters

  get id(): string {
    return this._id;
  }

  get aggregateType(): string {
    return this._aggregateType;
  }

  get aggregateId(): string {
    return this._aggregateId;
  }

  get eventType(): string {
    return this._eventType;
  }

  /** Versao do envelope congelada quando o evento foi produzido. */
  get version(): number {
    return this._version;
  }

  get requestId(): string | undefined {
    return this._requestId;
  }

  get payload(): Record<string, unknown> {
    return this._payload;
  }

  get status(): OutboxEventStatus {
    return this._status;
  }

  get processedAt(): Date | undefined {
    return this._processedAt;
  }

  get retryCount(): number {
    return this._retryCount;
  }

  get maxRetries(): number {
    return this._maxRetries;
  }

  get nextRetryAt(): Date | undefined {
    return this._nextRetryAt;
  }

  get errorMessage(): string | undefined {
    return this._errorMessage;
  }

  get createdAt(): Date {
    return this._createdAt;
  }

  // Status checks

  isPending(): boolean {
    return this._status === OutboxEventStatus.PENDING;
  }

  isProcessed(): boolean {
    return this._status === OutboxEventStatus.PROCESSED;
  }

  isFailed(): boolean {
    return this._status === OutboxEventStatus.FAILED;
  }

  canRetry(): boolean {
    return this._retryCount < this._maxRetries;
  }

  isReadyForRetry(): boolean {
    return (
      (this.isPending() || this.isFailed()) &&
      this.canRetry() &&
      (!this._nextRetryAt || this._nextRetryAt <= new Date())
    );
  }

  // Business methods

  /**
   * Mark the event as dispatched to the queue.
   */
  markAsDispatched(nextRetryAt: Date): void {
    this._status = OutboxEventStatus.DISPATCHED;
    this._nextRetryAt = nextRetryAt;
    this._errorMessage = undefined;
  }

  /**
   * Mark the event as processed.
   */
  markAsProcessed(): void {
    this._status = OutboxEventStatus.PROCESSED;
    this._processedAt = new Date();
    this._nextRetryAt = undefined;
    this._errorMessage = undefined;
  }

  /**
   * Mark the event as failed.
   * Native backoff in BullMQ replaces custom domain retries.
   */
  markAsFailed(error: string, nextRetryAt?: Date): void {
    this._retryCount++;
    this._status = OutboxEventStatus.FAILED;
    this._nextRetryAt = nextRetryAt;
    this._errorMessage = error;
  }

  /**
   * Mark the event as permanently failed after the execution engine exhausted retries.
   */
  markAsTerminalFailed(error: string): void {
    this._retryCount = this._maxRetries;
    this._status = OutboxEventStatus.FAILED;
    this._nextRetryAt = undefined;
    this._errorMessage = error;
  }

  /**
   * Reset the event so a DLQ requeue can execute the processor again.
   */
  resetForRequeue(watchdogUntil: Date): void {
    this._status = OutboxEventStatus.DISPATCHED;
    this._processedAt = undefined;
    this._retryCount = 0;
    this._nextRetryAt = watchdogUntil;
    this._errorMessage = undefined;
  }

  /**
   * Convert to plain object.
   */
  toObject(): OutboxEventObject {
    return {
      id: this._id,
      aggregateType: this._aggregateType,
      aggregateId: this._aggregateId,
      eventType: this._eventType,
      version: this._version,
      requestId: this._requestId,
      payload: this._payload,
      status: this._status,
      processedAt: this._processedAt,
      retryCount: this._retryCount,
      maxRetries: this._maxRetries,
      nextRetryAt: this._nextRetryAt,
      errorMessage: this._errorMessage,
      createdAt: this._createdAt,
    };
  }
}

/**
 * Properties needed to create a new OutboxEvent.
 */
export interface CreateOutboxEventProps {
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  requestId?: string;
  storeId?: string;
  /**
   * O ambiente do fato. Vai para `payload.environment` e e por ele que a
   * entrega escolhe os destinos: obrigatorio para que nenhum produtor novo
   * esqueca, porque evento sem ambiente nao e entregue a ninguem.
   */
  environment: Environment;
  payload: Record<string, unknown>;
  maxRetries?: number;
}

/**
 * All properties of an OutboxEvent (for reconstitution).
 */
export interface OutboxEventProps {
  id: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  version: number;
  requestId?: string;
  payload: Record<string, unknown>;
  status: OutboxEventStatus;
  processedAt?: Date;
  retryCount: number;
  maxRetries: number;
  nextRetryAt?: Date;
  errorMessage?: string;
  createdAt: Date;
}

/**
 * Simplified object representation.
 */
export interface OutboxEventObject {
  id: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  version: number;
  requestId?: string;
  payload: Record<string, unknown>;
  status: OutboxEventStatus;
  processedAt?: Date;
  retryCount: number;
  maxRetries: number;
  nextRetryAt?: Date;
  errorMessage?: string;
  createdAt: Date;
}
