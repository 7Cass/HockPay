import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import {
  EMPTY_PAGE,
  PAYMENT_QUERY,
  type PaymentObject,
  type PaymentQuery,
  paymentMethodCell,
  paymentsParams,
  paymentsResource,
} from './payments';

const BASE = 'http://localhost:3000/api/v1';

describe('pagamentos', () => {
  describe('parâmetros', () => {
    it('manda só página e limite quando nada foi filtrado', () => {
      expect(paymentsParams(PAYMENT_QUERY)).toEqual({ page: 1, limit: 20 });
    });

    it('traduz a busca da tela para o vocabulário da API', () => {
      const params = paymentsParams({ ...PAYMENT_QUERY, q: '  FIG-11134  ' });

      // A tela chama de busca; a API chama de externalId.
      expect(params).toEqual({ page: 1, limit: 20, externalId: 'FIG-11134' });
    });

    it('filtrar um dia só cobre o dia inteiro, e não um instante', () => {
      const params = paymentsParams({
        ...PAYMENT_QUERY,
        startDate: '2026-12-04',
        endDate: '2026-12-04',
      });

      // Com o `yyyy-mm-dd` cru a API lia meia-noite UTC nas duas pontas: um
      // intervalo vazio, e a lista do dia vinha vazia.
      expect(new Date(params['endDate']).getTime() - new Date(params['startDate']).getTime()).toBe(
        24 * 60 * 60 * 1000 - 1,
      );
      expect(params['startDate']).toBe(new Date(2026, 11, 4).toISOString());
    });

    it('ignora busca que é só espaço', () => {
      expect(paymentsParams({ ...PAYMENT_QUERY, q: '   ' })).toEqual({ page: 1, limit: 20 });
    });

    it('leva status e período quando escolhidos', () => {
      const params = paymentsParams({
        ...PAYMENT_QUERY,
        status: 'CONFIRMED',
        startDate: '2026-09-01',
        endDate: '2026-09-15',
        page: 3,
      });

      expect(params).toEqual({
        page: 3,
        limit: 20,
        status: 'CONFIRMED',
        startDate: new Date(2026, 8, 1, 0, 0, 0, 0).toISOString(),
        endDate: new Date(2026, 8, 15, 23, 59, 59, 999).toISOString(),
      });
    });
  });

  describe('método na lista', () => {
    const base = { id: 'pay-1', amount: 10000, status: 'CONFIRMED' } as PaymentObject;

    it('diz Pix num pagamento Pix, sem linha de cartão', () => {
      expect(paymentMethodCell({ ...base, paymentMethod: 'PIX' })).toEqual({
        method: 'Pix',
        card: null,
      });
    });

    it('diz cartão de crédito, com a Bandeira e o final', () => {
      const payment: PaymentObject = {
        ...base,
        paymentMethod: 'CREDIT_CARD',
        card: { brand: 'MASTERCARD', last4: '4444', expMonth: 7, expYear: 2029 },
      };

      expect(paymentMethodCell(payment)).toEqual({
        method: 'Cartão de crédito',
        card: 'Mastercard •••• 4444',
      });
    });

    it('lê o comprovante do mesmo jeito, que só tem a Bandeira e o final', () => {
      expect(
        paymentMethodCell({ paymentMethod: 'CREDIT_CARD', card: { brand: 'VISA', last4: '4242' } }),
      ).toEqual({ method: 'Cartão de crédito', card: 'Visa •••• 4242' });
      expect(paymentMethodCell({ paymentMethod: 'PIX' })).toEqual({ method: 'Pix', card: null });
    });
  });

  describe('recurso', () => {
    let http: HttpTestingController;

    beforeEach(() => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [provideHttpClient(), provideHttpClientTesting()],
      });
      http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    /** O recurso dispara no tick; o valor chega uma microtarefa depois dele. */
    async function settle(): Promise<void> {
      TestBed.tick();
      await Promise.resolve();
      TestBed.tick();
    }

    it('busca a lista e refaz sozinho quando a query muda', async () => {
      const query = signal<PaymentQuery>(PAYMENT_QUERY);
      const payments = TestBed.runInInjectionContext(() => paymentsResource(query));

      // Antes da resposta, a tela já tem uma lista — vazia, não `undefined`.
      expect(payments.value()).toEqual(EMPTY_PAGE);

      await settle();
      const first = http.expectOne((request) => request.url === `${BASE}/payments`);
      expect(first.request.params.get('page')).toBe('1');
      first.flush({ ...EMPTY_PAGE, total: 1092 });
      await settle();

      expect(payments.value().total).toBe(1092);

      query.set({ ...PAYMENT_QUERY, status: 'FAILED', page: 2 });
      await settle();

      const second = http.expectOne((request) => request.url === `${BASE}/payments`);
      expect(second.request.params.get('status')).toBe('FAILED');
      expect(second.request.params.get('page')).toBe('2');
      second.flush(EMPTY_PAGE);
      await settle();
    });

    it('em erro, value() devolve a lista vazia em vez de lançar', async () => {
      const payments = TestBed.runInInjectionContext(() =>
        paymentsResource(signal<PaymentQuery>(PAYMENT_QUERY)),
      );

      await settle();
      http
        .expectOne((request) => request.url === `${BASE}/payments`)
        .flush({ error: { message: 'boom' } }, { status: 500, statusText: 'Server Error' });
      await settle();

      // O Angular 21 lança `ResourceValueError` aqui; a tela que lia value()
      // fora do ramo de erro quebrava, e o painel de falha nunca aparecia.
      expect(payments.error()).toBeTruthy();
      expect(() => payments.value()).not.toThrow();
      expect(payments.value()).toEqual(EMPTY_PAGE);

      payments.reload();
      await settle();
      http
        .expectOne((request) => request.url === `${BASE}/payments`)
        .flush({ ...EMPTY_PAGE, total: 3 });
      await settle();

      expect(payments.error()).toBeUndefined();
      expect(payments.value().total).toBe(3);
    });
  });
});
