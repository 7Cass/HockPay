import { describe, expect, it } from 'vitest';
import { Customer, CustomerObject } from '../../domain/entities/customer.entity';
import { CustomerNotFoundError } from '../../domain/errors/customer-not-found.error';
import { ICustomerRepository } from '../../domain/repositories/customer.repository.interface';
import { Document } from '../../domain/value-objects/document.vo';
import { IUpdateCustomerInput, UpdateCustomerUseCase } from './update-customer.use-case';

/**
 * Repositorio em memoria que guarda uma copia e reconstitui na leitura, como o
 * banco faz: o que o caso de uso grava e o que a proxima leitura devolve. Ler
 * de volta e o que o lojista faz depois de salvar.
 */
function inMemoryCustomers(...customers: Customer[]) {
  const rows = new Map(customers.map((customer) => [customer.id, customer.toObject()]));
  const load = (row: CustomerObject) =>
    Customer.reconstitute({ ...row, document: new Document(row.document) });

  const repository: Pick<ICustomerRepository, 'findById' | 'findByExternalId' | 'update'> = {
    findById: async (id) => {
      const row = rows.get(id);
      return row ? load(row) : null;
    },
    findByExternalId: async (storeId, externalId) => {
      const row = [...rows.values()].find(
        (candidate) =>
          externalId !== undefined &&
          candidate.storeId === storeId &&
          candidate.externalId === externalId,
      );
      return row ? load(row) : null;
    },
    update: async (customer) => {
      rows.set(customer.id, customer.toObject());
    },
  };

  return {
    useCase: new UpdateCustomerUseCase(repository as ICustomerRepository),
    read: (id: string) => load(rows.get(id)!).toObject(),
  };
}

function checkoutCustomer(storeId = 'store-1') {
  return Customer.create({
    storeId,
    document: new Document('52998224725'),
    name: 'Ana Souza',
    email: 'ana@antigo.com',
    phone: '11999990000',
    street: 'Rua das Flores',
    number: '10',
    city: 'Sao Paulo',
    state: 'SP',
    zipCode: '01000-000',
  });
}

describe('UpdateCustomerUseCase', () => {
  it('edits a customer without externalId through the internal id', async () => {
    const customer = checkoutCustomer();
    const { useCase, read } = inMemoryCustomers(customer);

    const result = await useCase.execute({
      storeId: 'store-1',
      customerId: customer.id,
      email: 'ana@novo.com',
    });

    expect(result.customer.email).toBe('ana@novo.com');
    expect(read(customer.id).email).toBe('ana@novo.com');
    expect(read(customer.id).externalId).toBeUndefined();
  });

  it('treats a customer of another store as nonexistent and leaves it untouched', async () => {
    const foreign = checkoutCustomer('other-store');
    const { useCase, read } = inMemoryCustomers(foreign);

    await expect(
      useCase.execute({ storeId: 'store-1', customerId: foreign.id, email: 'x@y.com' }),
    ).rejects.toBeInstanceOf(CustomerNotFoundError);
    expect(read(foreign.id).email).toBe('ana@antigo.com');
  });

  it('fails when the internal id does not exist', async () => {
    const { useCase } = inMemoryCustomers();

    await expect(
      useCase.execute({ storeId: 'store-1', customerId: 'missing', name: 'X' }),
    ).rejects.toBeInstanceOf(CustomerNotFoundError);
  });

  it('clears every editable field sent as null', async () => {
    const customer = checkoutCustomer();
    const { useCase, read } = inMemoryCustomers(customer);

    await useCase.execute({
      storeId: 'store-1',
      customerId: customer.id,
      name: null,
      email: null,
      phone: null,
      street: null,
      number: null,
      complement: null,
      city: null,
      state: null,
      zipCode: null,
      country: null,
    });

    const after = read(customer.id);
    for (const field of [
      'name',
      'email',
      'phone',
      'street',
      'number',
      'complement',
      'city',
      'state',
      'zipCode',
      'country',
    ] as const) {
      expect(after[field], field).toBeUndefined();
    }
    expect(after.document).toBe('52998224725');
  });

  it('leaves fields that are not sent exactly as they were', async () => {
    const customer = checkoutCustomer();
    const { useCase, read } = inMemoryCustomers(customer);

    await useCase.execute({ storeId: 'store-1', customerId: customer.id, phone: null });

    expect(read(customer.id)).toMatchObject({
      name: 'Ana Souza',
      email: 'ana@antigo.com',
      street: 'Rua das Flores',
      number: '10',
      city: 'Sao Paulo',
      state: 'SP',
      zipCode: '01000-000',
      country: 'BR',
    });
    expect(read(customer.id).phone).toBeUndefined();
  });

  describe('through the externalId, as the integration does', () => {
    function integrationCustomer(storeId = 'store-1') {
      return Customer.create({
        storeId,
        externalId: 'cust_123',
        document: new Document('52998224725'),
        name: 'Ana Souza',
        email: 'ana@antigo.com',
        phone: '11999990000',
      });
    }

    it("keeps today's behaviour for a body without null", async () => {
      const customer = integrationCustomer();
      const { useCase, read } = inMemoryCustomers(customer);

      await useCase.execute({ storeId: 'store-1', externalId: 'cust_123', name: 'Ana S.' });

      expect(read(customer.id)).toMatchObject({
        name: 'Ana S.',
        email: 'ana@antigo.com',
        phone: '11999990000',
      });
    });

    it('clears a field sent as null', async () => {
      const customer = integrationCustomer();
      const { useCase, read } = inMemoryCustomers(customer);

      await useCase.execute({ storeId: 'store-1', externalId: 'cust_123', phone: null });

      expect(read(customer.id).phone).toBeUndefined();
      expect(read(customer.id).email).toBe('ana@antigo.com');
    });

    it('does not find a customer whose externalId belongs to another store', async () => {
      const foreign = integrationCustomer('other-store');
      const { useCase } = inMemoryCustomers(foreign);

      await expect(
        useCase.execute({ storeId: 'store-1', externalId: 'cust_123', name: 'X' }),
      ).rejects.toBeInstanceOf(CustomerNotFoundError);
    });

    it('never changes the document or the externalId, even if a caller sends them', async () => {
      const customer = integrationCustomer();
      const { useCase, read } = inMemoryCustomers(customer);
      // Um chamador em JS nao tem o tipo para impedi-lo de mandar os dois.
      const body: unknown = {
        storeId: 'store-1',
        customerId: customer.id,
        name: 'Ana S.',
        document: '11222333000181',
        externalId: 'cust_999',
      };

      await useCase.execute(body as IUpdateCustomerInput);

      expect(read(customer.id)).toMatchObject({
        name: 'Ana S.',
        externalId: 'cust_123',
        document: '52998224725',
      });
    });
  });
});
