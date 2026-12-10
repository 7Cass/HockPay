import {
  CreatePaymentUseCase,
  ICreatePaymentInput,
  CustomerPromotionPolicy,
  PaymentCustomerInput,
} from './create-payment.use-case';
import { Environment } from '../../domain/value-objects/environment.vo';
import { Document } from '../../domain/value-objects/document.vo';
import {
  CustomerCollectionMode,
  SessionStatus,
} from '../../domain/entities/checkout-session.entity';
import { isCardDecline, PaymentMethod } from '../../domain/entities/payment.entity';
import { CardInput } from '../../domain/policies/card-authorization.policy';
import { PaymentMethodNotAcceptedError } from '../../domain/errors/payment-method-not-accepted.error';
import { PublicPayment, toPublicPayment } from '../services/public-payment-view';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { CheckoutSessionNotFoundError } from '../../domain/errors/checkout-session-not-found.error';
import { CheckoutSessionExpiredError } from '../../domain/errors/checkout-session-expired.error';
import { CheckoutSessionInvalidStatusError } from '../../domain/errors/checkout-session-invalid-status.error';
import { InvalidDocumentError } from '../../domain/errors/invalid-document.error';
import { CustomerDocumentRequiredError } from '../../domain/errors/customer-document-required.error';

export interface IFulfillCheckoutSessionInput {
  token: string;
  requestId?: string;
  customer?: PaymentCustomerInput;
  environment: Environment;
  /**
   * O metodo que o comprador escolheu. Sem ele, Pix, como antes do cartao. Um
   * metodo que a sessao nao aceita e `PAYMENT_METHOD_NOT_ACCEPTED`.
   */
  paymentMethod?: PaymentMethod;
  /** O cartao como o comprador digitou, obrigatorio em `CREDIT_CARD`. */
  card?: CardInput;
}

export interface IFulfillCheckoutSessionOutput {
  sessionId: string;
  /**
   * `OPEN` quando o cartao foi recusado: a tentativa fica gravada e o
   * comprador tenta outro cartao ou troca para Pix. `COMPLETED` quando o
   * cartao foi aprovado ou o Pix foi gerado.
   */
  sessionStatus: SessionStatus;
  /** O pagamento desta tentativa (ou, num replay, o que fechou a sessao). */
  paymentId: string;
  payment?: PublicPayment;
}

export class FulfillCheckoutSessionUseCase {
  constructor(
    private readonly unitOfWork: IUnitOfWork,
    private readonly createPaymentUseCase: CreatePaymentUseCase,
  ) {}

  async execute(input: IFulfillCheckoutSessionInput): Promise<IFulfillCheckoutSessionOutput> {
    const result = await this.unitOfWork.execute(async (repos) => {
      const now = new Date();
      const session = await repos.checkoutSessionRepository.claimOpenByToken(input.token, now);

      if (!session) {
        const currentSession = await repos.checkoutSessionRepository.findByToken(input.token);

        if (!currentSession) {
          throw new CheckoutSessionNotFoundError(input.token);
        }

        if (currentSession.paymentId) {
          const closingPayment = await repos.paymentRepository.findById(currentSession.paymentId);
          return {
            output: {
              sessionId: currentSession.id,
              sessionStatus: currentSession.status,
              paymentId: currentSession.paymentId,
              payment: closingPayment ? toPublicPayment(closingPayment.toObject()) : undefined,
            },
            replayed: true as const,
          };
        }

        // A expiracao precisa sobreviver a recusa: lancar daqui fazia o
        // rollback desfazer o UPDATE. A recusa sobe depois do commit.
        if (currentSession.status === 'OPEN' && now > currentSession.expiresAt) {
          await repos.checkoutSessionRepository.expireOpenByToken(input.token, now);
          return { expired: true as const };
        }

        throw new CheckoutSessionInvalidStatusError(currentSession.status);
      }

      const paymentMethod = input.paymentMethod ?? PaymentMethod.PIX;
      if (!session.accepts(paymentMethod)) {
        throw new PaymentMethodNotAcceptedError(paymentMethod, session.paymentMethods);
      }

      const customer = resolveCheckoutCustomer(session.prefillCustomer, input.customer);

      if (
        session.customerCollectionMode === CustomerCollectionMode.IDENTIFIED &&
        !customer.document
      ) {
        throw new CustomerDocumentRequiredError();
      }

      if (customer.document && !Document.create(customer.document)) {
        throw new InvalidDocumentError(customer.document);
      }

      const paymentInput: ICreatePaymentInput = {
        storeId: session.storeId,
        amount: session.amount,
        description: session.description ?? undefined,
        customer,
        requestId: input.requestId,
        customerPromotionPolicy: CustomerPromotionPolicy.CHECKOUT_SESSION,
        environment: session.environment ?? input.environment,
        metadata: session.metadata ?? undefined,
        items: session.items,
        expiresAt: session.expiresAt,
        paymentMethod,
        card: input.card,
        checkoutSessionId: session.id,
      };
      const paymentResult = await this.createPaymentUseCase.executeInTransaction(
        paymentInput,
        repos,
      );

      const payment = paymentResult.payment;

      // Recusa nao fecha a sessao: a tentativa ja ficou gravada, ligada a ela,
      // e o comprador tenta de novo. Cartao aprovado ou Pix gerado fecham.
      if (!isCardDecline(payment)) {
        session.fulfill(payment.id);
        await repos.checkoutSessionRepository.save(session);
      }

      return {
        output: {
          sessionId: session.id,
          sessionStatus: session.status,
          paymentId: payment.id,
          payment: toPublicPayment(payment),
        },
        paymentInput,
        paymentResult,
      };
    });

    if ('expired' in result) {
      throw new CheckoutSessionExpiredError(input.token);
    }

    if (!('replayed' in result) || !result.replayed) {
      await this.createPaymentUseCase.scheduleExpirationAfterCommit(
        result.paymentInput,
        result.paymentResult,
      );
    }

    return result.output;
  }
}

function resolveCheckoutCustomer(
  prefillCustomer: PaymentCustomerInput | null,
  incomingCustomer?: PaymentCustomerInput,
): PaymentCustomerInput {
  return {
    externalId: prefillCustomer?.externalId,
    document: prefillCustomer?.document ?? incomingCustomer?.document,
    name: prefillCustomer?.name ?? incomingCustomer?.name,
    email: prefillCustomer?.email ?? incomingCustomer?.email,
  };
}
