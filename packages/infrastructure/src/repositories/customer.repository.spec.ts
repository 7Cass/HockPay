import { describe, expect, it, vi } from 'vitest';
import { Customer, Document } from '@hockpay/core';
import { CustomerRepository } from './customer.repository';

describe('CustomerRepository', () => {
  it('writes null for the fields an edit cleared, since undefined means "leave it" to Prisma', async () => {
    const prisma = {
      customer: {
        update: vi.fn().mockResolvedValue({}),
      },
    };
    const repository = new CustomerRepository(prisma as never);
    const customer = Customer.create({
      storeId: 'store-1',
      externalId: 'cust_123',
      document: new Document('52998224725'),
      name: 'Ana Souza',
      email: 'ana@exemplo.com',
      phone: '11999990000',
      street: 'Rua das Flores',
      number: '10',
      complement: 'Apto 1',
      city: 'Sao Paulo',
      state: 'SP',
      zipCode: '01000-000',
    });
    customer.update({ phone: null, complement: null, country: null, city: 'Campinas' });

    await repository.update(customer);

    expect(prisma.customer.update).toHaveBeenCalledTimes(1);
    const { where, data } = prisma.customer.update.mock.calls[0][0];
    expect(where).toEqual({ id: customer.id });
    expect(data).toMatchObject({
      externalId: 'cust_123',
      name: 'Ana Souza',
      email: 'ana@exemplo.com',
      phone: null,
      street: 'Rua das Flores',
      number: '10',
      complement: null,
      city: 'Campinas',
      state: 'SP',
      zipCode: '01000-000',
      country: null,
      updatedAt: customer.updatedAt,
    });
    expect(data).not.toHaveProperty('document');
  });
});
