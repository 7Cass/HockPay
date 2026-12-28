import {
  CheckoutSession,
  CustomerCollectionMode,
  CheckoutSessionPrefillCustomer,
  CheckoutPaymentMethod,
} from '../../domain/entities/checkout-session.entity';
import { CreateLineItemInput } from '../../domain/entities/line-item.entity';
import {
  ITransactedRepositories,
  IUnitOfWork,
} from '../../domain/repositories/unit-of-work.interface';
import { ITokenGeneratorPort } from '../ports/token-generator.port';
import { Environment } from '../../domain/value-objects/environment.vo';
import { StoreNotFoundError } from '../../domain/errors/store-not-found.error';
import { StoreInactiveError } from '../../domain/errors/store-inactive.error';
import { assertLiveEnvironmentEnabled } from '../services/live-environment-guard';
import { LineItemResolverService } from '../services/line-item-resolver.service';
import { FeePolicy } from '../services/fee-policy.service';

export interface ICreateCheckoutSessionInput {
  storeId: string;
  environment?: Environment;
  amount?: number;
  items?: CreateLineItemInput[];
  description?: string;
  customerCollectionMode?: CustomerCollectionMode;
  prefillCustomer?: CheckoutSessionPrefillCustomer;
  /**
   * Os metodos que o comprador pode escolher: subconjunto nao vazio de `PIX` e
   * `CREDIT_CARD`. Sem ele, so Pix, como antes do cartao.
   */
  paymentMethods?: readonly string[];
  successUrl?: string;
  cancelUrl?: string;
  metadata?: Record<string, unknown>;
  expiresInSeconds?: number;
}

export interface ICreateCheckoutSessionOutput {
  id: string;
  checkoutToken: string;
  checkoutUrl: string;
  customerCollectionMode: CustomerCollectionMode;
  prefillCustomer: CheckoutSessionPrefillCustomer | null;
  paymentMethods: CheckoutPaymentMethod[];
}

export class CreateCheckoutSessionUseCase {
  constructor(
    private readonly unitOfWork: IUnitOfWork,
    private readonly tokenGenerator: ITokenGeneratorPort,
    private readonly checkoutBaseUrl: string,
  ) {}

  async execute(input: ICreateCheckoutSessionInput): Promise<ICreateCheckoutSessionOutput> {
    return this.unitOfWork.execute((repos) => this.executeInTransaction(input, repos));
  }

  async executeInTransaction(
    input: ICreateCheckoutSessionInput,
    repos: ITransactedRepositories,
  ): Promise<ICreateCheckoutSessionOutput> {
    const store = await repos.storeRepository.findById(input.storeId);

    if (!store) throw new StoreNotFoundError(input.storeId);
    if (!store.isActive) throw new StoreInactiveError(store.id);
    const environment = input.environment ?? Environment.TEST;
    assertLiveEnvironmentEnabled(store, environment);

    const checkoutToken = this.tokenGenerator.generateBase64(32);
    const resolver = new LineItemResolverService(repos.productRepository);
    const resolvedItems = await resolver.resolve({
      storeId: input.storeId,
      environment,
      amount: input.amount,
      items: input.items,
    });

    const expirationSeconds = input.expiresInSeconds ?? 30 * 60;
    const expiresAt = new Date(Date.now() + expirationSeconds * 1000);

    const session = CheckoutSession.create({
      storeId: input.storeId,
      amount: resolvedItems.amount,
      environment,
      description: input.description,
      customerCollectionMode: input.customerCollectionMode ?? CustomerCollectionMode.IDENTIFIED,
      prefillCustomer: input.prefillCustomer,
      paymentMethods: input.paymentMethods,
      checkoutToken,
      successUrl: input.successUrl,
      cancelUrl: input.cancelUrl,
      metadata: input.metadata,
      items: resolvedItems.items,
      expiresAt,
    });

    // A taxa so e cobrada no pagamento, mas um valor que nao cobre a taxa do
    // metodo nunca vai poder ser pago com ele. Recusar aqui, com o mesmo
    // INVALID_PAYMENT_AMOUNT do pagamento, evita oferecer um metodo impagavel.
    // Cada metodo aceito e checado pela linha dele. Se a mesa subir a taxa
    // depois, o pagamento continua recusando.
    const feePolicy = new FeePolicy();
    for (const paymentMethod of session.paymentMethods) {
      feePolicy.calculate({
        amountInCents: session.amount,
        paymentMethod,
        terms: store.termsFor(paymentMethod),
      });
    }

    await repos.checkoutSessionRepository.save(session);

    return {
      id: session.id,
      checkoutToken,
      checkoutUrl: `${this.checkoutBaseUrl}/${checkoutToken}`,
      customerCollectionMode: session.customerCollectionMode,
      prefillCustomer: session.prefillCustomer,
      paymentMethods: session.paymentMethods,
    };
  }
}
