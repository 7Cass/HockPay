import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import type { PaymentTimeline } from '../../data/charges';
import { PaymentStatus, type PaymentObject } from '../../domain/api-contracts';
import { ConsolePaymentDetail } from './payment-detail';

const API = 'http://localhost:3000/api/v1';

/** Um cartão confirmado de R$ 100,00, sem estorno. */
function payment(overrides: Partial<PaymentObject> = {}): PaymentObject {
  return {
    id: 'pay-1',
    storeId: 'store-1',
    amount: 10000,
    fee: 399,
    netAmount: 9601,
    currency: 'BRL',
    description: 'Camiseta',
    status: PaymentStatus.CONFIRMED,
    paymentMethod: 'CREDIT_CARD',
    card: { brand: 'VISA', last4: '4242', expMonth: 12, expYear: 2030 },
    totalRefunded: 0,
    dispute: null,
    createdAt: new Date('2026-12-01T12:00:00.000Z'),
    updatedAt: new Date('2026-12-01T12:00:00.000Z'),
    ...overrides,
  };
}

function timeline(item: PaymentObject): PaymentTimeline {
  return {
    payment: item,
    relatedAttempts: [],
    refunds: [],
    transactions: [],
    webhookLogs: [],
    timeline: [],
  };
}

describe('ConsolePaymentDetail', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function open(item: PaymentObject) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'dashboard/payments/:id', component: ConsolePaymentDetail }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/dashboard/payments/${item.id}`, ConsolePaymentDetail);
    el = harness.routeNativeElement as HTMLElement;

    http.expectOne(`${API}/payments/${item.id}/timeline`).flush(timeline(item));
    await new Promise((resolve) => setTimeout(resolve));
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  function text(): string {
    return el.textContent?.replace(/\s+/g, ' ') ?? '';
  }

  function refundButton(): HTMLButtonElement | undefined {
    return Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find(
      (candidate) => candidate.textContent?.trim() === 'Estornar',
    );
  }

  function disputeSeal(): HTMLAnchorElement | null {
    return el.querySelector<HTMLAnchorElement>('a[href="/dashboard/disputes/dsp-1"]');
  }

  afterEach(() => http.verify());

  it('without a dispute, has no seal and the refund stays open', async () => {
    await open(payment());

    expect(el.querySelector('a[href^="/dashboard/disputes/"]')).toBeNull();
    expect(refundButton()?.disabled).toBe(false);
  });

  it('with an open dispute, shows the seal with its status and link, and explains the refund block', async () => {
    await open(
      payment({ dispute: { id: 'dsp-1', status: 'OPEN', reason: 'fraudulent', amount: 10000 } }),
    );

    const seal = disputeSeal();
    expect(seal).not.toBeNull();
    expect(seal!.textContent).toContain('Disputa');
    expect(seal!.textContent).toContain('Aberta');

    expect(refundButton()?.disabled).toBe(true);
    expect(text()).toContain('Este pagamento está em Disputa');
  });

  it('under review, the refund stays blocked', async () => {
    await open(
      payment({
        dispute: { id: 'dsp-1', status: 'UNDER_REVIEW', reason: 'duplicate', amount: 10000 },
      }),
    );

    expect(disputeSeal()!.textContent).toContain('Em análise');
    expect(refundButton()?.disabled).toBe(true);
  });

  it('after losing, the refund stays blocked and says why', async () => {
    await open(
      payment({ dispute: { id: 'dsp-1', status: 'LOST', reason: 'fraudulent', amount: 10000 } }),
    );

    expect(disputeSeal()!.textContent).toContain('Perdida');
    expect(refundButton()?.disabled).toBe(true);
    expect(text()).toContain('A Disputa deste pagamento foi perdida');
  });

  it('after winning, the refund is back', async () => {
    await open(
      payment({ dispute: { id: 'dsp-1', status: 'WON', reason: 'fraudulent', amount: 10000 } }),
    );

    expect(disputeSeal()!.textContent).toContain('Ganha');
    expect(refundButton()?.disabled).toBe(false);
  });

  describe('expected release', () => {
    /** A virada de 30/12 em Brasília: em Manaus ainda é 29/12, 23h. */
    const expectedReleaseAt = '2026-12-30T03:00:00.000Z';
    const zone = process.env['TZ'];

    function expectedRelease(): string | undefined {
      return el
        .querySelector('[data-testid="expected-release"]')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim();
    }

    afterEach(() => {
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    });

    it('shows the day in Brasilia while the payment is confirmed, in a browser of another zone', async () => {
      process.env['TZ'] = 'America/Manaus';
      expect(new Date(expectedReleaseAt).getDate()).toBe(29);

      await open(payment({ expectedReleaseAt }));

      expect(expectedRelease()).toContain('Liberação prevista');
      expect(expectedRelease()).toContain('30/12/26');
    });

    it('shows nothing on a confirmed payment that has no date', async () => {
      await open(payment());

      expect(expectedRelease()).toBeUndefined();
    });

    it.each([
      PaymentStatus.PENDING,
      PaymentStatus.RELEASED,
      PaymentStatus.REFUNDED,
      PaymentStatus.FAILED,
      PaymentStatus.EXPIRED,
    ])('shows nothing on a %s payment', async (status) => {
      await open(payment({ status, expectedReleaseAt }));

      expect(expectedRelease()).toBeUndefined();
    });
  });
});
