import { PaymentObject } from '../../domain/entities/payment.entity';
import { IPaymentRepository } from '../../domain/repositories/payment.repository.interface';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { Environment } from '../../domain/value-objects/environment.vo';
import { expireIfOverdue } from './expire-payment.use-case';

/**
 * Input DTO for GetPaymentUseCase.
 */
export interface IGetPaymentInput {
  storeId: string;
  paymentId: string;
  requestId?: string;
  environment: Environment;
}

/**
 * Output DTO for GetPaymentUseCase.
 */
export interface IGetPaymentOutput {
  payment: PaymentObject;
}

/**
 * Use Case: Get Payment
 *
 * Le o pagamento sem trava. Se ele esta PENDING e vencido, a leitura nao
 * grava por conta propria: entrega ao caminho unico de expiracao (o mesmo do
 * job e do confirm), que trava a linha, confere de novo e grava pagamento,
 * cobranca e eventos numa transacao so.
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
