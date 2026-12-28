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
  settlementDays: 30,
  feePercent: 1.5,
  feeFixed: 15,
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
};

describe('ConsoleSettings', () => {
  it('shows the release term by its name, and says the terms hold for new payments', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ConsoleSettings);
    http.expectOne(`${API}/stores`).flush({ stores: [STORE] });
    await fixture.whenStable();

    const text = (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
    expect(text).toContain('Prazo de liberação');
    expect(text).toContain('Em 30 dias');
    expect(text).toContain('Valem para pagamentos novos');
    expect(text).not.toMatch(/liquidação/i);
  });
});
