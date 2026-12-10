import { Environment, IReceiptRepository, Receipt } from '@hockpay/core';
import { PrismaClient, Prisma, Receipt as PrismaReceipt } from '@hockpay/database';
import { toDomainCardBrand, toDomainPaymentMethod, toDomainReceiptStatus } from './prisma-mapping';

export class ReceiptRepository implements IReceiptRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async findById(id: string): Promise<Receipt | null> {
    const data = await this.prisma.receipt.findUnique({
      where: { id },
      include: { payment: { select: { customerId: true } } },
    });

    if (!data) return null;
    return this.toDomain(data);
  }

  async findByPaymentId(paymentId: string): Promise<Receipt | null> {
    const data = await this.prisma.receipt.findUnique({
      where: { paymentId },
      include: { payment: { select: { customerId: true } } },
    });

    if (!data) return null;
    return this.toDomain(data);
  }

  async findByReceiptNumber(receiptNumber: string): Promise<Receipt | null> {
    const data = await this.prisma.receipt.findUnique({
      where: { receiptNumber },
      include: { payment: { select: { customerId: true } } },
    });

    if (!data) return null;
    return this.toDomain(data);
  }

  async findByStoreId(
    storeId: string,
    page = 1,
    limit = 20,
    filters?: {
      receiptNumber?: string;
      customerId?: string;
      environment?: Environment;
    },
  ): Promise<{ items: Receipt[]; total: number }> {
    const skip = (page - 1) * limit;
    const paymentFilter = {
      ...(filters?.customerId ? { customerId: filters.customerId } : {}),
      ...(filters?.environment ? { environment: filters.environment } : {}),
    };
    const where: Prisma.ReceiptWhereInput = {
      storeId,
      ...(filters?.receiptNumber ? { receiptNumber: filters.receiptNumber } : {}),
      ...(Object.keys(paymentFilter).length > 0 ? { payment: paymentFilter } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.receipt.findMany({
        where,
        include: { payment: { select: { customerId: true } } },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.receipt.count({ where }),
    ]);

    return {
      items: items.map((item) => this.toDomain(item)),
      total,
    };
  }

  async save(receipt: Receipt): Promise<void> {
    await this.prisma.receipt.create({
      data: {
        id: receipt.id,
        receiptNumber: receipt.receiptNumber,
        paymentId: receipt.paymentId,
        storeId: receipt.storeId,
        payerName: receipt.payerName,
        payerDocument: receipt.payerDocument,
        payerEmail: receipt.payerEmail,
        payeeName: receipt.payeeName,
        payeeDocument: receipt.payeeDocument,
        amount: receipt.amount,
        fee: receipt.fee,
        netAmount: receipt.netAmount,
        currency: receipt.currency,
        description: receipt.description,
        paymentMethod: receipt.paymentMethod,
        cardBrand: receipt.card?.brand ?? null,
        cardLast4: receipt.card?.last4 ?? null,
        status: receipt.status,
        issuedAt: receipt.issuedAt,
        createdAt: receipt.createdAt,
        updatedAt: receipt.updatedAt,
      },
    });
  }

  async update(receipt: Receipt): Promise<void> {
    await this.prisma.receipt.update({
      where: { id: receipt.id },
      data: {
        status: receipt.status,
        updatedAt: receipt.updatedAt,
      },
    });
  }

  async incrementCounter(storeId: string, date: string): Promise<number> {
    const result = await this.prisma.receiptCounter.upsert({
      where: {
        storeId_date: { storeId, date },
      },
      create: { storeId, date, sequence: 1 },
      update: { sequence: { increment: 1 } },
    });

    return result.sequence;
  }

  private toDomain(
    data: PrismaReceipt & { payment?: { customerId: string | null } | null },
  ): Receipt {
    return Receipt.reconstitute({
      id: data.id,
      receiptNumber: data.receiptNumber,
      paymentId: data.paymentId,
      customerId: data.payment?.customerId ?? undefined,
      storeId: data.storeId,
      payerName: data.payerName ?? undefined,
      payerDocument: data.payerDocument ?? undefined,
      payerEmail: data.payerEmail ?? undefined,
      payeeName: data.payeeName,
      payeeDocument: data.payeeDocument ?? undefined,
      amount: data.amount,
      fee: data.fee,
      netAmount: data.netAmount,
      currency: data.currency,
      description: data.description ?? undefined,
      paymentMethod: toDomainPaymentMethod(data.paymentMethod),
      card:
        data.cardBrand && data.cardLast4
          ? { brand: toDomainCardBrand(data.cardBrand), last4: data.cardLast4 }
          : undefined,
      status: toDomainReceiptStatus(data.status),
      issuedAt: data.issuedAt,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
    });
  }
}
