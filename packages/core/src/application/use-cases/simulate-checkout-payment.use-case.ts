import { Payment, PaymentObject } from '../../domain/entities/payment.entity';
import { PublicPayment, toPublicPayment } from '../services/public-payment-view';
import { IPaymentRepository } from '../../domain/repositories/payment.repository.interface';
import { ICheckoutSessionRepository } from '../../domain/repositories/checkout-session.repository.interface';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { InvalidSimulationActionError } from '../../domain/errors/invalid-simulation-action.error';
import { ConfirmPaymentUseCase } from './confirm-payment.use-case';
import { ExpirePaymentUseCase } from './expire-payment.use-case';
import { FailPaymentUseCase } from './fail-payment.use-case';

/**
 * Simulation action type.
 */
export type SimulateAction = 'confirm' | 'expire' | 'fail';

/**
 * Input DTO for SimulateCheckoutPaymentUseCase.
 */
export interface ISimulateCheckoutInput {
  paymentId: string;
  checkoutToken: string;
  action: SimulateAction;
  requestId?: string;
}

/**
 * Output DTO for SimulateCheckoutPaymentUseCase.
 */
export interface ISimulateCheckoutOutput {
  payment: PublicPayment;
}

/**
 * Use Case: Simulate Checkout Payment
 *
 * This use case allows simulating payment actions via payment ID.
 *
 * Actions:
 * - confirm: Delegates to ConfirmPaymentUseCase (creates receipt, updates account, etc.)
 * - expire: Delegates to ExpirePaymentUseCase
 * - fail: Delegates to FailPaymentUseCase
 *
 * Environment:
 * - TEST always works.
 * - LIVE works only while the desk keeps the store enabled. The check is not
 *   repeated here: the use case this delegates to already refuses inside its
 *   own transaction, and two gates for one rule is one gate too many.
 */
export class SimulateCheckoutPaymentUseCase {
  constructor(
    private readonly paymentRepository: IPaymentRepository,
    private readonly checkoutSessionRepository: ICheckoutSessionRepository,
    private readonly confirmPaymentUseCase: ConfirmPaymentUseCase,
    private readonly expirePaymentUseCase: ExpirePaymentUseCase,
    private readonly failPaymentUseCase: FailPaymentUseCase,
  ) {}

  async execute(input: ISimulateCheckoutInput): Promise<ISimulateCheckoutOutput> {
    const session = await this.checkoutSessionRepository.findByToken(input.checkoutToken);

    if (!session?.paymentId || session.paymentId !== input.paymentId) {
      throw new PaymentNotFoundError(input.paymentId);
    }

    // Find payment to validate environment before delegating
    const payment = await this.paymentRepository.findById(input.paymentId);

    if (!payment) {
      throw new PaymentNotFoundError(input.paymentId);
    }

    if (payment.storeId !== session.storeId) {
      throw new PaymentNotFoundError(input.paymentId);
    }

    // A rota e publica (quem tem o token do checkout chama): a resposta sai
    // pela projecao publica, sem pagador, taxa nem metadata.
    const result = await this.runAction(input.action, payment, input.requestId);
    return { payment: toPublicPayment(result.payment) };
  }

  private runAction(
    action: SimulateAction,
    payment: Payment,
    requestId: string | undefined,
  ): Promise<{ payment: PaymentObject }> {
    switch (action) {
      case 'confirm':
        return this.confirmPaymentUseCase.execute({
          storeId: payment.storeId,
          paymentId: payment.id,
          callerEnvironment: payment.environment,
          requestId,
        });

      case 'expire':
        return this.expirePaymentUseCase.execute({
          storeId: payment.storeId,
          paymentId: payment.id,
          callerEnvironment: payment.environment,
          requestId,
          strictPending: true,
        });

      case 'fail':
        return this.failPaymentUseCase.execute({
          paymentId: payment.id,
          storeId: payment.storeId,
          callerEnvironment: payment.environment,
          requestId,
          reason: 'Simulated failure',
        });

      default:
        throw new InvalidSimulationActionError(action);
    }
  }
}
