import { PaymentObject } from '../../domain/entities/payment.entity';
import { IPaymentRepository } from '../../domain/repositories/payment.repository.interface';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { Environment } from '../../domain/value-objects/environment.vo';
import { expireIfOverdue } from './expire-payment.use-case';

export interface IGetPaymentInput {
  storeId: string;
  paymentId: string;
  requestId?: string;
  environment: Environment;
}

export interface IGetPaymentOutput {
  payment: PaymentObject;
}

/**
 * Reads the payment without a lock. If it is PENDING and overdue, the read
 * does not write on its own: it hands it to the single expiration path (the
 * same as the job's and the confirm's), which locks the row, checks again and
 * writes payment, charge and events in one transaction.
 */
export class GetPaymentUseCase {
  constructor(
    private readonly paymentRepository: IPaymentRepository,
    private readonly unitOfWork: IUnitOfWork,
  ) {}

  async execute(input: IGetPaymentInput): Promise<IGetPaymentOutput> {
    const payment = await this.paymentRepository.findByIdAndStoreId(input.paymentId, input.storeId);

    if (!payment || payment.environment !== input.environment) {
      throw new PaymentNotFoundError(input.paymentId);
    }

    return {
      payment: await expireIfOverdue(this.unitOfWork, payment, input.requestId),
    };
  }
}
