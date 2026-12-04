import { PaymentLinkStatus } from '../../domain/entities/payment-link.entity';
import {
  PublicPayment,
  PublicPixCharge,
  toPublicPayment,
  toPublicPixCharge,
} from '../services/public-payment-view';
import { PublicLineItem, toPublicLineItem } from '../../domain/entities/line-item.entity';
import { IPaymentLinkRepository } from '../../domain/repositories/payment-link.repository.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { PaymentLinkNotFoundError } from '../../domain/errors/payment-link-not-found.error';
import { PaymentLinkUnavailableError } from '../../domain/errors/payment-link-unavailable.error';
export { PaymentLinkUnavailableError } from '../../domain/errors/payment-link-unavailable.error';

export interface IOpenPaymentLinkOutput {
  paymentLink: {
    id: string;
    publicToken: string;
    amount: number;
    currency: string;
    title: string | null;
    description: string | null;
    items: PublicLineItem[];
    status: PaymentLinkStatus;
    expiresAt: Date | null;
    cancelledAt: Date | null;
  };
  pixCharge: PublicPixCharge;
  lastPayment?: PublicPayment | null;
  actions: {
    canPay: boolean;
    canFail: boolean;
  };
}

export class OpenPaymentLinkUseCase {
  constructor(private readonly paymentLinkRepository: IPaymentLinkRepository) {}

  async execute(input: { publicToken: string }): Promise<IOpenPaymentLinkOutput> {
    const item = await this.paymentLinkRepository.findPublicByToken(input.publicToken);

    if (!item) throw new PaymentLinkNotFoundError(input.publicToken);
    if (item.status === 'CANCELLED') {
      throw new PaymentLinkUnavailableError('Payment link has been cancelled');
    }
    if (item.status === 'EXPIRED') {
      throw new PaymentLinkUnavailableError('Payment link has expired');
    }

    // A abertura e o passo do meio do funil da visao geral (`linksOpened`), e
    // esta leitura e o unico lugar em que o comprador aparece antes de pagar.
    // So conta link ainda cobravel: reabrir o comprovante de um link pago nao
    // e abertura.
    let status = item.status;
    if (!item.openedAt && (status === 'ACTIVE' || status === 'OPENED')) {
      await this.paymentLinkRepository.markOpened(item.id, new Date());
      status = 'OPENED';
    }

    return {
      paymentLink: {
        id: item.id,
        publicToken: item.publicToken,
        amount: item.amount,
        currency: item.currency,
        title: item.title,
        description: item.description,
        items: item.items.map(toPublicLineItem),
        status,
        expiresAt: item.expiresAt,
        cancelledAt: item.cancelledAt,
      },
      // Rota publica: o token do link e feito para ser divulgado, entao o
      // comprovante sai pela projecao publica, sem dado do pagador anterior.
      pixCharge: toPublicPixCharge(item.pixCharge),
      lastPayment: item.lastPayment ? toPublicPayment(item.lastPayment) : null,
      actions: {
        canPay: this.canSimulate(item.environment, status),
        canFail: this.canSimulate(item.environment, status),
      },
    };
  }

  private canSimulate(environment: Environment, status: PaymentLinkStatus): boolean {
    return environment === Environment.TEST && (status === 'ACTIVE' || status === 'OPENED');
  }
}
