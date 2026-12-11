import {
  Customer as DomainCustomer,
  CustomerProps,
  Document,
  ICustomerRepository,
  ListCustomersParams,
  ListCustomersResult,
} from '@hockpay/core';
import { Customer as PrismaCustomer, Prisma, PrismaClient } from '@hockpay/database';
import { fromPrismaJsonObject, toOptionalPrismaJson } from './prisma-mapping';

/**
 * Shared implementation of ICustomerRepository using Prisma.
 *
 * This repository can be used by both API and Worker apps.
 * Each app provides its own PrismaClient instance.
 */
export class CustomerRepository implements ICustomerRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async save(customer: DomainCustomer): Promise<void> {
    await this.prisma.customer.create({
      data: {
        id: customer.id,
        storeId: customer.storeId,
        externalId: customer.externalId,
        name: customer.name,
        email: customer.email,
        document: customer.document.value,
        phone: customer.phone,
        street: customer.street,
        number: customer.number,
        complement: customer.complement,
        city: customer.city,
        state: customer.state,
        zipCode: customer.zipCode,
        country: customer.country,
        metadata: toOptionalPrismaJson(customer.metadata),
        createdAt: customer.createdAt,
        updatedAt: customer.updatedAt,
      },
    });
  }

  async findById(id: string): Promise<DomainCustomer | null> {
    const prismaCustomer = await this.prisma.customer.findUnique({
      where: { id },
    });

    if (!prismaCustomer) return null;
    return this.toDomain(prismaCustomer);
  }

  async findByExternalId(storeId: string, externalId: string): Promise<DomainCustomer | null> {
    const prismaCustomer = await this.prisma.customer.findFirst({
      where: {
        storeId,
        externalId,
      },
    });

    if (!prismaCustomer) return null;
    return this.toDomain(prismaCustomer);
  }

  async findByDocument(storeId: string, document: string): Promise<DomainCustomer | null> {
    const normalizedDocument = document.replace(/\D/g, '');

    const prismaCustomer = await this.prisma.customer.findFirst({
      where: {
        storeId,
        document: normalizedDocument,
      },
    });

    if (!prismaCustomer) return null;
    return this.toDomain(prismaCustomer);
  }

  async update(customer: DomainCustomer): Promise<void> {
    await this.prisma.customer.update({
      where: { id: customer.id },
      // `?? null`: para o Prisma, `undefined` e "nao mexe". Um campo que a
      // edicao limpou e `undefined` na entidade, e tem que virar `null` aqui.
      data: {
        externalId: customer.externalId ?? null,
        name: customer.name ?? null,
        email: customer.email ?? null,
        phone: customer.phone ?? null,
        street: customer.street ?? null,
        number: customer.number ?? null,
        complement: customer.complement ?? null,
        city: customer.city ?? null,
        state: customer.state ?? null,
        zipCode: customer.zipCode ?? null,
        country: customer.country ?? null,
        metadata: toOptionalPrismaJson(customer.metadata),
        updatedAt: customer.updatedAt,
      },
    });
  }

  async list(storeId: string, params: ListCustomersParams): Promise<ListCustomersResult> {
    const page = params.page ?? 1;
    const limit = params.limit ?? 10;
    const skip = (page - 1) * limit;

    const where = {
      storeId,
      ...(params.search && {
        OR: [
          { name: { contains: params.search, mode: 'insensitive' as const } },
          { email: { contains: params.search, mode: 'insensitive' as const } },
          { document: { contains: params.search } },
          {
            externalId: {
              contains: params.search,
              mode: 'insensitive' as const,
            },
          },
        ],
      }),
    };

    const [prismaCustomers, total] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.customer.count({ where }),
    ]);

    return {
      customers: prismaCustomers.map((customer) => this.toDomain(customer)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async delete(id: string): Promise<void> {
    await this.prisma.customer.delete({
      where: { id },
    });
  }

  private toDomain(prismaCustomer: PrismaCustomer): DomainCustomer {
    const props: CustomerProps = {
      id: prismaCustomer.id,
      storeId: prismaCustomer.storeId,
      externalId: prismaCustomer.externalId ?? undefined,
      name: prismaCustomer.name ?? undefined,
      email: prismaCustomer.email ?? undefined,
      document: new Document(prismaCustomer.document),
      phone: prismaCustomer.phone ?? undefined,
      street: prismaCustomer.street ?? undefined,
      number: prismaCustomer.number ?? undefined,
      complement: prismaCustomer.complement ?? undefined,
      city: prismaCustomer.city ?? undefined,
      state: prismaCustomer.state ?? undefined,
      zipCode: prismaCustomer.zipCode ?? undefined,
      country: prismaCustomer.country ?? undefined,
      metadata: fromPrismaJsonObject(prismaCustomer.metadata),
      createdAt: prismaCustomer.createdAt,
      updatedAt: prismaCustomer.updatedAt,
    };

    return DomainCustomer.reconstitute(props);
  }
}
