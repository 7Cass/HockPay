import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  CreateCustomerUseCase,
  CustomerNotFoundError,
  GetCustomerByIdUseCase,
  GetCustomerUseCase,
  ListCustomersUseCase,
  UpdateCustomerUseCase,
} from '@hockpay/core';
import { CustomerController } from './customer.controller';
import { UpdateCustomerDto } from './dtos/update-customer.dto';

// O mesmo pipe global de main.ts: e ele que decide 400 vs. o use case.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

function updateBody(value: unknown): Promise<UpdateCustomerDto> {
  return pipe.transform(value, {
    type: 'body',
    metatype: UpdateCustomerDto,
  }) as Promise<UpdateCustomerDto>;
}

const customerObject = {
  id: 'customer-1',
  storeId: 'store-1',
  document: '52998224725',
  formattedDocument: '529.982.247-25',
  documentType: 'CPF' as const,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('CustomerController', () => {
  let controller: CustomerController;
  let createCustomerUseCase: { execute: jest.Mock };
  let listCustomersUseCase: { execute: jest.Mock };
  let getCustomerUseCase: { execute: jest.Mock };
  let getCustomerByIdUseCase: { execute: jest.Mock };
  let updateCustomerUseCase: { execute: jest.Mock };

  beforeEach(() => {
    createCustomerUseCase = { execute: jest.fn() };
    listCustomersUseCase = { execute: jest.fn() };
    getCustomerUseCase = { execute: jest.fn() };
    getCustomerByIdUseCase = { execute: jest.fn() };
    updateCustomerUseCase = { execute: jest.fn() };

    controller = new CustomerController(
      createCustomerUseCase as unknown as CreateCustomerUseCase,
      listCustomersUseCase as unknown as ListCustomersUseCase,
      getCustomerUseCase as unknown as GetCustomerUseCase,
      getCustomerByIdUseCase as unknown as GetCustomerByIdUseCase,
      updateCustomerUseCase as unknown as UpdateCustomerUseCase,
    );
  });

  it('forwards list filters to the list use case', async () => {
    listCustomersUseCase.execute.mockResolvedValue({
      customers: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
    });

    await controller.listCustomers(
      {
        page: 1,
        limit: 20,
        search: 'cliente',
      },
      'store-1',
    );

    expect(listCustomersUseCase.execute).toHaveBeenCalledWith({
      storeId: 'store-1',
      page: 1,
      limit: 20,
      search: 'cliente',
    });
  });

  it('loads a customer by internal id for dashboard navigation', async () => {
    getCustomerByIdUseCase.execute.mockResolvedValue({
      customer: {
        id: 'customer-1',
        storeId: 'store-1',
        document: '52998224725',
        formattedDocument: '529.982.247-25',
        documentType: 'CPF',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    const result = await controller.getCustomerById('customer-1', 'store-1');

    expect(getCustomerByIdUseCase.execute).toHaveBeenCalledWith({
      storeId: 'store-1',
      customerId: 'customer-1',
    });
    expect(result.customer.id).toBe('customer-1');
  });

  it('maps customer-not-found errors to NotFoundException on id lookup', async () => {
    getCustomerByIdUseCase.execute.mockRejectedValue(
      new CustomerNotFoundError('customer-404'),
    );

    await expect(
      controller.getCustomerById('customer-404', 'store-1'),
    ).rejects.toBeInstanceOf(CustomerNotFoundError);
  });

  describe('editing a customer', () => {
    beforeEach(() => {
      updateCustomerUseCase.execute.mockResolvedValue({
        customer: customerObject,
      });
    });

    it('edits by internal id for the dashboard, with null clearing a field', async () => {
      const dto = await updateBody({ email: 'ana@novo.com', phone: null });

      const result = await controller.updateCustomerById(
        'customer-1',
        dto,
        'store-1',
      );

      expect(updateCustomerUseCase.execute).toHaveBeenCalledWith({
        storeId: 'store-1',
        customerId: 'customer-1',
        email: 'ana@novo.com',
        phone: null,
      });
      expect(result.customer.id).toBe('customer-1');
    });

    it('lets the externalId route clear with null too', async () => {
      const dto = await updateBody({ phone: null });

      await controller.updateCustomer('cust_123', dto, 'store-1');

      expect(updateCustomerUseCase.execute).toHaveBeenCalledWith({
        storeId: 'store-1',
        externalId: 'cust_123',
        phone: null,
      });
    });

    it('passes fields the body did not send as absent, so they do not change', async () => {
      const dto = await updateBody({ name: 'Ana S.' });

      await controller.updateCustomerById('customer-1', dto, 'store-1');

      expect(updateCustomerUseCase.execute).toHaveBeenCalledWith({
        storeId: 'store-1',
        customerId: 'customer-1',
        name: 'Ana S.',
      });
    });

    it('surfaces a customer of another store as not found', async () => {
      updateCustomerUseCase.execute.mockRejectedValue(
        new CustomerNotFoundError('customer-foreign'),
      );

      await expect(
        controller.updateCustomerById(
          'customer-foreign',
          await updateBody({ name: 'X' }),
          'store-1',
        ),
      ).rejects.toBeInstanceOf(CustomerNotFoundError);
    });

    describe('body validation', () => {
      it('accepts null in every editable field', async () => {
        const body = {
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
        };

        await expect(updateBody(body)).resolves.toMatchObject(body);
      });

      it.each(['01000-000', '01000000'])(
        'accepts the zipCode %s',
        async (zipCode) => {
          await expect(updateBody({ zipCode })).resolves.toMatchObject({
            zipCode,
          });
        },
      );

      it.each([
        { email: 'nao-e-email' },
        { email: '' },
        { zipCode: '0100-000' },
        { zipCode: '01000-0000' },
        { zipCode: 'abcde-fgh' },
        { state: 'SAO' },
      ])('rejects %j', async (body) => {
        await expect(updateBody(body)).rejects.toBeInstanceOf(
          BadRequestException,
        );
      });

      it.each([{ document: '11222333000181' }, { externalId: 'cust_999' }])(
        'rejects %j, which are not editable',
        async (body) => {
          await expect(updateBody(body)).rejects.toBeInstanceOf(
            BadRequestException,
          );
        },
      );
    });
  });
});
