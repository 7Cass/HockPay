import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import type { CustomerDetail } from '../../data/customers';
import { ConsoleCustomerDetail } from './customer-detail';

const API = 'http://localhost:3000/api/v1';

/** O cliente que nasceu num payment link: sem `externalId`. */
function customer(overrides: Partial<CustomerDetail> = {}): CustomerDetail {
  return {
    id: 'customer-1',
    storeId: 'store-1',
    document: '52998224725',
    formattedDocument: '529.982.247-25',
    documentType: 'CPF',
    name: 'Ana Souza',
    email: 'ana@antigo.com',
    phone: '11999990000',
    street: 'Rua das Flores',
    number: '10',
    city: 'São Paulo',
    state: 'SP',
    zipCode: '01000-000',
    country: 'BR',
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-01T12:00:00.000Z',
    ...overrides,
  };
}

describe('ConsoleCustomerDetail', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function open(initial: CustomerDetail = customer()) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'dashboard/customers/:id', component: ConsoleCustomerDetail }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });

    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dashboard/customers/customer-1', ConsoleCustomerDetail);

    http.expectOne(`${API}/customers/id/customer-1`).flush({ customer: initial });
    http
      .expectOne((req) => req.url === `${API}/payments`)
      .flush({ payments: [], total: 0, page: 1, limit: 10, totalPages: 1 });
    http
      .expectOne((req) => req.url === `${API}/receipts`)
      .flush({ receipts: [], total: 0, page: 1, limit: 10, totalPages: 1 });

    el = harness.routeNativeElement as HTMLElement;
    await settle();
  }

  async function settle() {
    // O Salvar continua depois do `await` do comando, fora do que o
    // `whenStable` acompanha: uma volta do event loop deixa ele terminar.
    await new Promise((resolve) => setTimeout(resolve));
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  function button(label: string): HTMLButtonElement | undefined {
    return Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find(
      (candidate) => candidate.textContent?.trim() === label,
    );
  }

  async function click(label: string) {
    button(label)!.click();
    await settle();
  }

  function field(id: string): HTMLInputElement | null {
    return el.querySelector<HTMLInputElement>(`#${id}`);
  }

  async function type(id: string, value: string) {
    const input = field(id)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  function fact(term: string): string {
    const row = Array.from(el.querySelectorAll('.cus-facts > div')).find(
      (candidate) => candidate.querySelector('dt')?.textContent?.trim() === term,
    );
    return row?.querySelector('dd')?.textContent?.trim() ?? '';
  }

  function text(): string {
    return el.textContent?.replace(/\s+/g, ' ') ?? '';
  }

  afterEach(() => http.verify());

  it('opens the form with the current data, document and externalId read only, and the TEST and LIVE notice', async () => {
    await open(customer({ externalId: 'cust_123' }));

    await click('Editar');

    expect(field('cus-name')!.value).toBe('Ana Souza');
    expect(field('cus-email')!.value).toBe('ana@antigo.com');
    expect(field('cus-phone')!.value).toBe('11999990000');
    expect(field('cus-street')!.value).toBe('Rua das Flores');
    expect(field('cus-number')!.value).toBe('10');
    expect(field('cus-complement')!.value).toBe('');
    expect(field('cus-city')!.value).toBe('São Paulo');
    expect(field('cus-state')!.value).toBe('SP');
    expect(field('cus-zip')!.value).toBe('01000-000');
    expect(field('cus-country')!.value).toBe('BR');

    // Documento e externalId aparecem, e nenhum dos dois e um campo.
    expect(fact('CPF')).toBe('529.982.247-25');
    expect(fact('External ID')).toBe('cust_123');
    const values = Array.from(el.querySelectorAll('input')).map((input) => input.value);
    expect(values).not.toContain('52998224725');
    expect(values).not.toContain('529.982.247-25');
    expect(values).not.toContain('cust_123');

    expect(text()).toContain('vale para TEST e LIVE');
  });

  it('saves through the internal id, sending null for an erased field and only what changed', async () => {
    await open();
    await click('Editar');

    await type('cus-email', 'ana@novo.com');
    await type('cus-phone', '');
    await click('Salvar');

    const request = http.expectOne(`${API}/customers/id/customer-1`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ email: 'ana@novo.com', phone: null });

    request.flush({
      customer: customer({
        email: 'ana@novo.com',
        phone: undefined,
        updatedAt: '2026-12-10T12:00:00.000Z',
      }),
    });
    await settle();

    // O formulario fecha e o cadastro mostra o que foi gravado.
    expect(field('cus-email')).toBeNull();
    expect(fact('E-mail')).toBe('ana@novo.com');
    expect(fact('Telefone')).toBe('—');
  });

  it.each([
    ['cus-email', 'ana@', 'e-mail'],
    ['cus-zip', '0100-000', 'CEP'],
  ])('blocks %s = %s before sending, with the API rules', async (id, value, word) => {
    await open();
    await click('Editar');

    await type(id, value);
    await click('Salvar');

    http.expectNone(`${API}/customers/id/customer-1`);
    expect(text()).toContain(word);
    expect(field(id)).not.toBeNull();
  });

  it('accepts the CEP without the hyphen, as the API does', async () => {
    await open();
    await click('Editar');

    await type('cus-zip', '01310100');
    await click('Salvar');

    const request = http.expectOne(`${API}/customers/id/customer-1`);
    expect(request.request.body).toEqual({ zipCode: '01310100' });
    request.flush({ customer: customer({ zipCode: '01310100' }) });
    await settle();
  });

  it('keeps the form open with the API message when the save fails', async () => {
    await open();
    await click('Editar');

    await type('cus-name', 'Ana S.');
    await click('Salvar');

    http.expectOne(`${API}/customers/id/customer-1`).flush(
      {
        error: { code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found', requestId: 'req_1' },
      },
      { status: 404, statusText: 'Not Found' },
    );
    await settle();

    expect(field('cus-name')!.value).toBe('Ana S.');
    expect(text()).toContain('Customer not found');
  });

  it('discards what was typed on Cancelar', async () => {
    await open();
    await click('Editar');

    await type('cus-email', 'outro@x.com');
    await click('Cancelar');

    http.expectNone(`${API}/customers/id/customer-1`);
    expect(field('cus-email')).toBeNull();
    expect(fact('E-mail')).toBe('ana@antigo.com');
  });
});
