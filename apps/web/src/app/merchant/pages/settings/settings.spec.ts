import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import type { Store } from '../../domain/api-contracts';
import { ConsoleSettings } from './settings';

const API = 'http://localhost:3000/api/v1';

const STORE: Store = {
  id: 'store-1',
  name: 'Café Figo',
  slug: 'cafe-figo',
  isActive: true,
  liveStatus: 'APPROVED',
  commercialTerms: {
    PIX: { feePercent: 1.19, feeFixed: 0, releaseDays: 2 },
    CREDIT_CARD: { feePercent: 3.99, feeFixed: 39, releaseDays: 30 },
  },
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
};

describe('ConsoleSettings', () => {
  async function open(store: Store = STORE): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ConsoleSettings);
    http.expectOne(`${API}/stores`).flush({ stores: [store] });
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  const textOf = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  /** `[método, taxa, prazo]` de cada linha da condição, como a tela a escreve. */
  const termsLines = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('.set-terms li')).map((line) => [
      textOf(line.querySelector('h3')),
      ...Array.from(line.querySelectorAll('dd')).map(textOf),
    ]);

  it('shows one line per method, and leaves out a fixed fee that is zero', async () => {
    const el = await open();

    expect(termsLines(el)).toEqual([
      ['Pix', '1,19%', 'Em 2 dias'],
      ['Cartão de crédito', '3,99% + R$ 0,39', 'Em 30 dias'],
    ]);
  });

  it('reads a condition with no fee and no wait in words', async () => {
    const el = await open({
      ...STORE,
      commercialTerms: {
        ...STORE.commercialTerms,
        PIX: { feePercent: 0, feeFixed: 0, releaseDays: 0 },
      },
    });

    expect(termsLines(el)[0]).toEqual(['Pix', 'Sem taxa', 'No mesmo dia']);
  });

  it('shows the release term by its name, and says the terms hold for new payments', async () => {
    const text = textOf(await open());

    expect(text).toContain('Prazo de liberação');
    expect(text).toContain('Valem para pagamentos novos');
    expect(text).not.toMatch(/liquidação/i);
  });
});
