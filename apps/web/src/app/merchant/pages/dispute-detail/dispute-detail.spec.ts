import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { AuthService } from '../../domain/api-contracts';
import type { DisputeView } from '../../data/disputes';
import { dispute } from '../disputes/dispute.fixture';
import { ConsoleDisputeDetail } from './dispute-detail';

const API = 'http://localhost:3000/api/v1';

describe('ConsoleDisputeDetail', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function settle() {
    await new Promise((resolve) => setTimeout(resolve));
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  async function nudge() {
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
  }

  async function open(initial: DisputeView, environment: 'TEST' | 'LIVE' = 'TEST') {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'dashboard/disputes/:id', component: ConsoleDisputeDetail }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).currentUser.set({ currentEnvironment: environment } as never);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/dashboard/disputes/${initial.id}`, ConsoleDisputeDetail);
    el = harness.routeNativeElement as HTMLElement;

    http.expectOne(`${API}/disputes/${initial.id}`).flush({ dispute: initial });
    await settle();
  }

  function text(): string {
    return el.textContent?.replace(/\s+/g, ' ') ?? '';
  }

  function fact(term: string): string {
    const row = Array.from(el.querySelectorAll('.dsp-facts > div')).find(
      (candidate) => candidate.querySelector('dt')?.textContent?.trim() === term,
    );
    return row?.querySelector('dd')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  function button(label: string): HTMLButtonElement | undefined {
    return Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find(
      (candidate) => candidate.textContent?.trim() === label,
    );
  }

  function field(id: string): HTMLInputElement | HTMLTextAreaElement {
    return el.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
  }

  async function type(id: string, value: string) {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  afterEach(() => http.verify());

  it('shows the payment with a link, the reason, the amount, the fee and the deadline', async () => {
    await open(dispute());

    expect(fact('Motivo')).toContain('Fraude');
    expect(fact('Motivo')).toContain('fraudulent');
    expect(fact('Valor disputado')).toBe('R$ 75,00');
    expect(fact('Tarifa de Disputa')).toBe('R$ 15,00');
    expect(fact('Prazo de resposta')).toContain('3 dias');
    expect(fact('Desfecho')).toBe('Aguardando a sua Evidência');
    expect(text()).toContain('Aberta');

    const link = el.querySelector<HTMLAnchorElement>('a[href="/dashboard/payments/pay-1"]');
    expect(link).not.toBeNull();
  });

  it('asks for the evidence text, counts up to 2.000 characters, and sends the optional fields', async () => {
    await open(dispute());

    const send = () => button('Enviar Evidência')!;
    expect(send().disabled).toBe(true);
    expect(text()).toContain('0 / 2000');

    await type('dsp-text', 'O pedido foi entregue no endereço do comprador.');
    expect(text()).toContain('47 / 2000');
    expect(field('dsp-text').getAttribute('maxlength')).toBe('2000');

    await type('dsp-tracking', 'BR123456789');
    await type('dsp-delivered', '2026-12-05');
    await type('dsp-order-url', 'https://loja.example/pedidos/77');
    expect(send().disabled).toBe(false);

    send().click();
    await nudge();

    const request = http.expectOne(`${API}/disputes/dsp-1111-2222/evidence`);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Idempotency-Key')).toBeTruthy();
    expect(request.request.body).toEqual({
      text: 'O pedido foi entregue no endereço do comprador.',
      trackingCode: 'BR123456789',
      deliveredAt: '2026-12-05',
      orderUrl: 'https://loja.example/pedidos/77',
    });

    request.flush({
      dispute: dispute({
        status: 'UNDER_REVIEW',
        evidence: {
          text: 'O pedido foi entregue no endereço do comprador.',
          trackingCode: 'BR123456789',
          deliveredAt: '2026-12-05T00:00:00.000Z',
          orderUrl: 'https://loja.example/pedidos/77',
          submittedAt: '2026-12-11T15:00:00.000Z',
        },
      }),
    });
    await settle();

    // A Disputa passa a "Em análise" e a Evidencia fica em leitura.
    expect(text()).toContain('Em análise');
    expect(el.querySelector('#dsp-text')).toBeNull();
    expect(button('Enviar Evidência')).toBeUndefined();
    expect(fact('Texto')).toBe('O pedido foi entregue no endereço do comprador.');
    expect(fact('Rastreio')).toBe('BR123456789');
    expect(fact('URL do pedido')).toBe('https://loja.example/pedidos/77');
    expect(fact('Entregue em')).toBe('05/12/2026');
  });

  it('sends only the text when nothing else is filled', async () => {
    await open(dispute());

    await type('dsp-text', '  Compra reconhecida pelo titular.  ');
    button('Enviar Evidência')!.click();
    await nudge();

    const request = http.expectOne(`${API}/disputes/dsp-1111-2222/evidence`);
    expect(request.request.body).toEqual({ text: 'Compra reconhecida pelo titular.' });
    request.flush({ dispute: dispute({ status: 'UNDER_REVIEW' }) });
    await settle();
  });

  it('shows the API refusal and keeps the form', async () => {
    await open(dispute());

    await type('dsp-text', 'Entregue.');
    button('Enviar Evidência')!.click();
    await nudge();

    http
      .expectOne(`${API}/disputes/dsp-1111-2222/evidence`)
      .flush(
        { error: { code: 'DISPUTE_NOT_OPEN', message: 'A Disputa nao esta aberta.' } },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();

    expect(text()).toContain('A Disputa nao esta aberta.');
    expect(field('dsp-text')).not.toBeNull();
  });

  it('out of OPEN, has no form: a lost one without answer says the deadline passed', async () => {
    await open(
      dispute({
        status: 'LOST',
        respondBy: '2026-12-01T12:00:00.000Z',
        closedAt: '2026-12-01T12:01:00.000Z',
        decision: {
          by: 'SYSTEM',
          operatorId: null,
          reason: null,
          decidedAt: '2026-12-01T12:01:00.000Z',
        },
      }),
    );

    expect(el.querySelector('#dsp-text')).toBeNull();
    expect(text()).toContain('O prazo passou sem resposta');
    expect(fact('Desfecho')).toContain('Perdida');
    expect(text()).toContain('Perdida');
  });

  it('OPEN past its deadline has no form: the deadline passed, and the loss is on its way', async () => {
    await open(dispute({ respondBy: new Date(Date.now() - 60_000).toISOString() }));

    expect(el.querySelector('#dsp-text')).toBeNull();
    expect(button('Enviar Evidência')).toBeUndefined();
    expect(text()).toContain('O prazo de resposta passou');
    expect(fact('Prazo de resposta')).toContain('Prazo vencido');
  });

  it('a won one shows the evidence that was sent and the outcome', async () => {
    await open(
      dispute({
        status: 'WON',
        evidence: {
          text: 'Entregue com assinatura.',
          trackingCode: null,
          deliveredAt: null,
          orderUrl: null,
          submittedAt: '2026-12-11T15:00:00.000Z',
        },
        decision: {
          by: 'OPERATOR',
          operatorId: 'op-1',
          reason: 'Comprovante de entrega aceito',
          decidedAt: '2026-12-12T10:00:00.000Z',
        },
        closedAt: '2026-12-12T10:00:00.000Z',
      }),
    );

    expect(el.querySelector('#dsp-text')).toBeNull();
    expect(fact('Texto')).toBe('Entregue com assinatura.');
    expect(fact('Rastreio')).toBe('—');
    expect(fact('Desfecho')).toContain('Ganha');
    expect(text()).toContain('Comprovante de entrega aceito');
  });

  it('in TEST, an OPEN or UNDER_REVIEW one can simulate win and lose', async () => {
    await open(dispute({ status: 'UNDER_REVIEW' }));

    expect(button('Simular ganho')).toBeDefined();
    button('Simular perda')!.click();
    await nudge();

    const request = http.expectOne(`${API}/disputes/dsp-1111-2222/simulate/lose`);
    expect(request.request.method).toBe('POST');
    request.flush({ dispute: dispute({ status: 'LOST' }), payment: {} });
    await settle();

    expect(text()).toContain('Perdida');
    expect(button('Simular ganho')).toBeUndefined();
    expect(button('Simular perda')).toBeUndefined();
  });

  it('in LIVE, never offers the simulation', async () => {
    await open(dispute(), 'LIVE');

    expect(button('Simular ganho')).toBeUndefined();
    expect(button('Simular perda')).toBeUndefined();
    expect(field('dsp-text')).not.toBeNull();
  });
});
