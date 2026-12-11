import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';

import { ApiClientService } from '../domain/api-contracts';
import type { Account } from '../domain/api-contracts';
import { OperatorInvestigationService } from './operator-investigation.service';

describe('OperatorInvestigationService', () => {
  let responses: Subject<{ account: Account }>[];
  let service: OperatorInvestigationService;

  const account = (environment: 'TEST' | 'LIVE'): { account: Account } => ({
    account: {
      id: `acc-${environment}`,
      storeId: 'store-1',
      environment,
      available: environment === 'LIVE' ? 500 : 9,
      pending: 0,
      blocked: 0,
      currency: 'BRL',
      updatedAt: '2026-12-04T00:00:00.000Z',
    },
  });

  beforeEach(() => {
    responses = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ApiClientService,
          useValue: {
            get: () => {
              const response = new Subject<{ account: Account }>();
              responses.push(response);
              return response.asObservable();
            },
          },
        },
      ],
    });
    service = TestBed.inject(OperatorInvestigationService);
  });

  it('uma resposta TEST atrasada não aparece na tela que já lê LIVE', () => {
    service.loadAccount('store-1', 'TEST');
    service.loadAccount('store-1', 'LIVE');

    responses[1].next(account('LIVE'));
    responses[0].next(account('TEST'));

    expect(service.account.data()?.account.environment).toBe('LIVE');
  });

  it('trocar de ambiente tira o dado do outro da tela antes da resposta', () => {
    service.loadAccount('store-1', 'TEST');
    responses[0].next(account('TEST'));
    responses[0].complete();

    service.loadAccount('store-1', 'LIVE');

    expect(service.account.data()).toBeNull();
    expect(service.account.isLoading()).toBe(true);
  });

  it('recarregar o mesmo escopo mantém o dado enquanto a resposta não chega', () => {
    service.loadAccount('store-1', 'LIVE');
    responses[0].next(account('LIVE'));
    responses[0].complete();

    service.loadAccount('store-1', 'LIVE');

    expect(service.account.data()?.account.environment).toBe('LIVE');
  });
});
