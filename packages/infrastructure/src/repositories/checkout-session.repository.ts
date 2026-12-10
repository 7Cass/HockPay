import {
  ICheckoutSessionRepository,
  CheckoutSession as DomainCheckoutSession,
} from '@hockpay/core';
import { PrismaClient, Prisma } from '@hockpay/database';
import {
  fromPrismaJsonObject,
  toDomainCustomerCollectionMode,
  toDomainEnvironment,
  toDomainSessionStatus,
  toOptionalPrismaJson,
} from './prisma-mapping';

const checkoutSessionInclude = {
  items: { orderBy: { createdAt: 'asc' } },
} as const satisfies Prisma.CheckoutSessionInclude;

type CheckoutSessionWithItems = Prisma.CheckoutSessionGetPayload<{
  include: typeof checkoutSessionInclude;
}>;

export class CheckoutSessionRepository implements ICheckoutSessionRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async save(session: DomainCheckoutSession): Promise<void> {
    await this.prisma.checkoutSession.upsert({
      where: { id: session.id },
      update: {
        status: session.status,
        paymentId: session.paymentId,
        customerCollectionMode: session.customerCollectionMode,
        prefillCustomer: toOptionalPrismaJson(session.prefillCustomer),
        metadata: toOptionalPrismaJson(session.metadata),
        environment: session.environment,
        updatedAt: session.updatedAt,
      },
      create: {
        id: session.id,
        storeId: session.storeId,
        amount: session.amount,
        currency: session.currency,
        environment: session.environment,
        description: session.description,
        customerCollectionMode: session.customerCollectionMode,
        prefillCustomer: toOptionalPrismaJson(session.prefillCustomer),
        paymentMethods: session.paymentMethods,
        checkoutToken: session.checkoutToken,
        expiresAt: session.expiresAt,
        successUrl: session.successUrl,
        cancelUrl: session.cancelUrl,
        metadata: toOptionalPrismaJson(session.metadata),
        status: session.status,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        items: {
          create: session.items.map((item) => ({
            id: item.id ?? crypto.randomUUID(),
            productId: item.productId ?? null,
            productExternalId: item.productExternalId ?? null,
            name: item.name,
            description: item.description ?? null,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            totalPrice: item.totalPrice,
            imageUrl: item.imageUrl ?? null,
            metadata: toOptionalPrismaJson(item.metadata),
            createdAt: item.createdAt ?? new Date(),
            updatedAt: item.updatedAt ?? new Date(),
          })),
        },
      },
    });
  }

  async findById(id: string): Promise<DomainCheckoutSession | null> {
    const prismaSession = await this.prisma.checkoutSession.findUnique({
      where: { id },
      include: this.includeItems(),
    });

    if (!prismaSession) return null;
    return this.toDomain(prismaSession);
  }

  async findByToken(token: string): Promise<DomainCheckoutSession | null> {
    const prismaSession = await this.prisma.checkoutSession.findUnique({
      where: { checkoutToken: token },
      include: this.includeItems(),
    });

    if (!prismaSession) return null;
    return this.toDomain(prismaSession);
  }

  async claimOpenByToken(token: string, now: Date): Promise<DomainCheckoutSession | null> {
    const result = await this.prisma.checkoutSession.updateMany({
      where: {
        checkoutToken: token,
        status: 'OPEN',
        paymentId: null,
        expiresAt: { gt: now },
      },
      data: {
        updatedAt: now,
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findByToken(token);
  }

  async expireOpenByToken(token: string, now: Date): Promise<DomainCheckoutSession | null> {
    const result = await this.prisma.checkoutSession.updateMany({
      where: {
        checkoutToken: token,
        status: 'OPEN',
        expiresAt: { lte: now },
      },
      data: {
        status: 'EXPIRED',
        updatedAt: now,
      },
    });

    if (result.count === 0) {
      return null;
    }

    return this.findByToken(token);
  }

  async findByPaymentId(paymentId: string): Promise<DomainCheckoutSession | null> {
    const prismaSession = await this.prisma.checkoutSession.findUnique({
      where: { paymentId },
      include: this.includeItems(),
    });

    if (!prismaSession) return null;
    return this.toDomain(prismaSession);
  }

  private includeItems() {
    return checkoutSessionInclude;
  }

  private toDomain(prismaSession: CheckoutSessionWithItems): DomainCheckoutSession {
    return DomainCheckoutSession.create({
      id: prismaSession.id,
      storeId: prismaSession.storeId,
      amount: prismaSession.amount,
      currency: prismaSession.currency,
      environment: toDomainEnvironment(prismaSession.environment),
      description: prismaSession.description ?? undefined,
      customerCollectionMode: toDomainCustomerCollectionMode(prismaSession.customerCollectionMode),
      prefillCustomer: fromPrismaJsonObject(prismaSession.prefillCustomer),
      paymentMethods: prismaSession.paymentMethods,
      paymentId: prismaSession.paymentId ?? undefined,
      checkoutToken: prismaSession.checkoutToken,
      status: toDomainSessionStatus(prismaSession.status),
      expiresAt: prismaSession.expiresAt,
      successUrl: prismaSession.successUrl ?? undefined,
      cancelUrl: prismaSession.cancelUrl ?? undefined,
      metadata: fromPrismaJsonObject(prismaSession.metadata),
      items: (prismaSession.items ?? []).map((item) => ({
        id: item.id,
        productId: item.productId ?? undefined,
        productExternalId: item.productExternalId ?? undefined,
        name: item.name,
        description: item.description ?? undefined,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        totalPrice: item.totalPrice,
        imageUrl: item.imageUrl ?? undefined,
        metadata: fromPrismaJsonObject(item.metadata),
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      })),
      createdAt: prismaSession.createdAt,
      updatedAt: prismaSession.updatedAt,
    });
  }
}
