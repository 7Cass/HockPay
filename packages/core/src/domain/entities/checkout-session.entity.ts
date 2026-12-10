import { LineItemObject } from './line-item.entity';
import { Environment } from '../value-objects/environment.vo';
import { CheckoutSessionInvalidStatusError } from '../errors/checkout-session-invalid-status.error';
import { InvalidCheckoutPaymentMethodsError } from '../errors/invalid-checkout-payment-methods.error';
import { PaymentMethod } from './payment.entity';

/** Os metodos que uma checkout session pode aceitar. */
export const CHECKOUT_PAYMENT_METHODS = [PaymentMethod.PIX, PaymentMethod.CREDIT_CARD] as const;
export type CheckoutPaymentMethod = (typeof CHECKOUT_PAYMENT_METHODS)[number];

export type SessionStatus = 'OPEN' | 'COMPLETED' | 'EXPIRED';
export enum CustomerCollectionMode {
  IDENTIFIED = 'IDENTIFIED',
  GUEST = 'GUEST',
}

export interface CheckoutSessionPrefillCustomer {
  externalId?: string;
  document?: string;
  name?: string;
  email?: string;
}

export interface CheckoutSessionProps {
  id?: string;
  storeId: string;
  amount: number;
  currency?: string;
  environment?: Environment;
  description?: string;
  customerCollectionMode?: CustomerCollectionMode;
  prefillCustomer?: CheckoutSessionPrefillCustomer | null;
  /** Os metodos que o comprador pode escolher. Sem eles, so Pix. */
  paymentMethods?: readonly string[];
  paymentId?: string;
  checkoutToken: string;
  status?: SessionStatus;
  expiresAt: Date;
  successUrl?: string;
  cancelUrl?: string;
  metadata?: Record<string, unknown>;
  items?: LineItemObject[];
  createdAt?: Date;
  updatedAt?: Date;
}

export interface CheckoutSessionObject {
  id: string;
  storeId: string;
  amount: number;
  currency: string;
  environment: Environment;
  description: string | null;
  customerCollectionMode: CustomerCollectionMode;
  prefillCustomer: CheckoutSessionPrefillCustomer | null;
  paymentMethods: CheckoutPaymentMethod[];
  /** O pagamento que fechou a sessao. Um cartao recusado nao fecha. */
  paymentId: string | null;
  checkoutToken: string;
  status: SessionStatus;
  expiresAt: Date;
  successUrl: string | null;
  cancelUrl: string | null;
  metadata: Record<string, unknown> | null;
  items: LineItemObject[];
  createdAt: Date;
  updatedAt: Date;
}

type CheckoutSessionState = Required<Omit<CheckoutSessionProps, 'paymentMethods'>> & {
  paymentMethods: CheckoutPaymentMethod[];
};

export class CheckoutSession {
  private props: CheckoutSessionState;

  private constructor(props: CheckoutSessionProps) {
    this.props = {
      ...props,
      id: props.id ?? crypto.randomUUID(),
      currency: props.currency ?? 'BRL',
      environment: props.environment ?? Environment.TEST,
      description: props.description ?? null,
      customerCollectionMode: props.customerCollectionMode ?? CustomerCollectionMode.IDENTIFIED,
      prefillCustomer: props.prefillCustomer ?? null,
      paymentMethods: normalizePaymentMethods(props.paymentMethods),
      paymentId: props.paymentId ?? null,
      status: props.status ?? 'OPEN',
      successUrl: props.successUrl ?? null,
      cancelUrl: props.cancelUrl ?? null,
      metadata: props.metadata ?? null,
      items: props.items ?? [],
      createdAt: props.createdAt ?? new Date(),
      updatedAt: props.updatedAt ?? new Date(),
    } as CheckoutSessionState;
  }

  public static create(props: CheckoutSessionProps): CheckoutSession {
    return new CheckoutSession(props);
  }

  // Getters
  get id(): string {
    return this.props.id;
  }
  get storeId(): string {
    return this.props.storeId;
  }
  get amount(): number {
    return this.props.amount;
  }
  get currency(): string {
    return this.props.currency;
  }
  get environment(): Environment {
    return this.props.environment;
  }
  get description(): string | null {
    return this.props.description;
  }
  get customerCollectionMode(): CustomerCollectionMode {
    return this.props.customerCollectionMode;
  }
  get prefillCustomer(): CheckoutSessionPrefillCustomer | null {
    return this.props.prefillCustomer;
  }
  get paymentMethods(): CheckoutPaymentMethod[] {
    return [...this.props.paymentMethods];
  }
  accepts(method: PaymentMethod): method is CheckoutPaymentMethod {
    return (this.props.paymentMethods as PaymentMethod[]).includes(method);
  }
  get paymentId(): string | null {
    return this.props.paymentId;
  }
  get checkoutToken(): string {
    return this.props.checkoutToken;
  }
  get status(): SessionStatus {
    return this.props.status;
  }
  get expiresAt(): Date {
    return this.props.expiresAt;
  }
  get successUrl(): string | null {
    return this.props.successUrl;
  }
  get cancelUrl(): string | null {
    return this.props.cancelUrl;
  }
  get metadata(): Record<string, unknown> | null {
    return this.props.metadata;
  }
  get items(): LineItemObject[] {
    return this.props.items;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
  get updatedAt(): Date {
    return this.props.updatedAt;
  }

  // Actions
  public fulfill(paymentId: string): void {
    if (this.props.status !== 'OPEN') {
      throw new CheckoutSessionInvalidStatusError(this.props.status);
    }
    this.props.paymentId = paymentId;
    this.props.status = 'COMPLETED';
    this.props.updatedAt = new Date();
  }

  public expire(): void {
    if (this.props.status === 'OPEN') {
      this.props.status = 'EXPIRED';
      this.props.updatedAt = new Date();
    }
  }

  public toObject(): CheckoutSessionObject {
    return { ...this.props, paymentMethods: [...this.props.paymentMethods] };
  }
}

/**
 * Sem lista, a sessao aceita so Pix, como antes do cartao. Com lista, ela tem
 * que ser um subconjunto nao vazio de PIX e CREDIT_CARD; repetidos contam uma
 * vez, e a ordem e sempre Pix antes de cartao.
 */
function normalizePaymentMethods(methods: readonly string[] | undefined): CheckoutPaymentMethod[] {
  if (methods === undefined) return [PaymentMethod.PIX];
  if (
    !Array.isArray(methods) ||
    methods.length === 0 ||
    methods.some((method) => !(CHECKOUT_PAYMENT_METHODS as readonly string[]).includes(method))
  ) {
    throw new InvalidCheckoutPaymentMethodsError();
  }
  return CHECKOUT_PAYMENT_METHODS.filter((method) => methods.includes(method));
}
