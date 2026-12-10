import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreatePaymentDto } from '../../modules/payment/dtos/create-payment.dto';
import { SimulateFailQueryDto } from '../../modules/payment/dtos/simulate-payment.dto';
import { CreateCheckoutSessionDto } from '../../modules/checkout-session/dtos/create-checkout-session.dto';
import { FulfillCheckoutSessionDto } from '../../modules/checkout-session/dtos/fulfill-checkout-session.dto';
import { CreatePaymentLinkDto } from '../../modules/payment-link/dtos/create-payment-link.dto';
import {
  FailPaymentLinkDto,
  PayPaymentLinkDto,
} from '../../modules/payment-link/dtos/simulate-payment-link.dto';
import { CreateProductDto } from '../../modules/product/dtos/product.dto';
import { ListTransactionsQueryDto } from '../../modules/transaction/dtos/list-transactions-query.dto';
import { ListReceiptsQueryDto } from '../../modules/receipt/dtos/list-receipts.dto';
import { ListCustomerHistoryReceiptsQueryDto } from '../../modules/customer-history/dtos/receipt-history.dto';
import { ListOperatorStoresQueryDto } from '../../modules/operator/dtos/operator-store.dto';

// O mesmo pipe global de main.ts: e ele que decide 400 vs. o use case.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

function run(
  metatype: new () => object,
  value: unknown,
  type: 'body' | 'query' = 'body',
) {
  return pipe.transform(value, { type, metatype });
}

const INT4_MAX = 2_147_483_647;

describe('request DTO validation', () => {
  describe('CreatePaymentDto.customer (C9)', () => {
    const base = { amount: 1000 };

    it('rejects a numeric document instead of letting the core crash', async () => {
      await expect(
        run(CreatePaymentDto, { ...base, customer: { document: 52998224725 } }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects unknown customer fields like any other body field', async () => {
      await expect(
        run(CreatePaymentDto, {
          ...base,
          customer: { document: '52998224725', evil: 'x' },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('enforces the declared limits on nested fields', async () => {
      await expect(
        run(CreatePaymentDto, {
          ...base,
          customer: { document: '52998224725', state: 'Sao Paulo' },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
      { document: '52998224725' },
      { document: '529.982.247-25' },
      { document: '11.222.333/0001-81' },
      { externalId: 'cust_123' },
      { externalId: 'cust_123', document: '52998224725' },
    ])(
      'accepts the customer shapes the use case supports: %j',
      async (customer) => {
        const dto = (await run(CreatePaymentDto, {
          ...base,
          customer,
        })) as CreatePaymentDto;
        expect(dto.customer).toMatchObject(customer);
      },
    );
  });

  describe('money ceilings fit the int4 columns (C10)', () => {
    it.each([
      [
        CreatePaymentDto,
        { amount: INT4_MAX + 1, customer: { document: '52998224725' } },
      ],
      [CreatePaymentLinkDto, { amount: INT4_MAX + 1 }],
      [CreateCheckoutSessionDto, { amount: INT4_MAX + 1 }],
      [CreateProductDto, { name: 'Produto', price: INT4_MAX + 1 }],
      [
        CreateCheckoutSessionDto,
        { items: [{ productId: 'p1', quantity: INT4_MAX + 1 }] },
      ],
    ])('%p refuses a value above int4 with 400', async (metatype, body) => {
      await expect(run(metatype, body)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('accepts the int4 maximum itself', async () => {
      await expect(
        run(CreatePaymentLinkDto, { amount: INT4_MAX }),
      ).resolves.toMatchObject({
        amount: INT4_MAX,
      });
    });
  });

  describe('list page size (C45)', () => {
    it.each([
      ListTransactionsQueryDto,
      ListReceiptsQueryDto,
      ListCustomerHistoryReceiptsQueryDto,
    ])('%p refuses limit above 100', async (metatype) => {
      await expect(
        run(metatype, { limit: '100000000' }, 'query'),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        run(metatype, { limit: '100' }, 'query'),
      ).resolves.toMatchObject({
        limit: 100,
      });
    });
  });

  describe('simulation bodies and queries (C47)', () => {
    it('rejects a non-string payer document on payment link pay', async () => {
      await expect(
        run(PayPaymentLinkDto, { customer: { document: 123 } }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts the payer as the checkout sends it, formatted or not', async () => {
      await expect(
        run(PayPaymentLinkDto, {
          customer: { document: '529.982.247-25', name: 'Ana' },
        }),
      ).resolves.toMatchObject({ customer: { document: '529.982.247-25' } });
      await expect(run(PayPaymentLinkDto, {})).resolves.toEqual({});
    });

    it('rejects a fail reason that is not a string', async () => {
      await expect(
        run(FailPaymentLinkDto, { reason: { a: 1 } }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        run(SimulateFailQueryDto, { reason: ['a', 'b'] }, 'query'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an unknown liveStatus and a non-numeric limit on the operator queue', async () => {
      await expect(
        run(ListOperatorStoresQueryDto, { liveStatus: 'xyz' }, 'query'),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        run(ListOperatorStoresQueryDto, { limit: 'abc' }, 'query'),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        run(
          ListOperatorStoresQueryDto,
          { liveStatus: 'PENDING', limit: '20' },
          'query',
        ),
      ).resolves.toMatchObject({ liveStatus: 'PENDING', limit: 20 });
    });
  });

  describe('cartao no checkout hospedado', () => {
    it('passes the chosen method and the raw card to the domain, which owns their format', async () => {
      const card = { number: '4242 4242', expMonth: '13', cvc: 123 };
      await expect(
        run(FulfillCheckoutSessionDto, {
          customer: {},
          paymentMethod: 'CREDIT_CARD',
          card,
        }),
      ).resolves.toMatchObject({ paymentMethod: 'CREDIT_CARD', card });
    });

    it('passes paymentMethods to the domain but still requires a list', async () => {
      await expect(
        run(CreateCheckoutSessionDto, {
          amount: 1000,
          paymentMethods: ['PIX', 'BOLETO'],
        }),
      ).resolves.toMatchObject({ paymentMethods: ['PIX', 'BOLETO'] });
      await expect(
        run(CreateCheckoutSessionDto, { amount: 1000, paymentMethods: 'PIX' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('checkout return URLs (C53)', () => {
    it.each([
      'loja.com.br/obrigado',
      'ftp://loja.com.br/obrigado',
      'javascript:alert(1)',
    ])('refuses %s as successUrl and cancelUrl', async (url) => {
      await expect(
        run(CreateCheckoutSessionDto, { amount: 1000, successUrl: url }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        run(CreateCheckoutSessionDto, { amount: 1000, cancelUrl: url }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each(['https://loja.com.br/obrigado', 'http://localhost:3010/obrigado'])(
      'accepts %s',
      async (url) => {
        await expect(
          run(CreateCheckoutSessionDto, {
            amount: 1000,
            successUrl: url,
            cancelUrl: url,
          }),
        ).resolves.toMatchObject({ successUrl: url });
      },
    );
  });
});
