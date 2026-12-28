import { TestBed } from '@angular/core/testing';
import { firstValueFrom, Subject } from 'rxjs';

import { ApiClientService } from '../domain/api-contracts';
import { type AdminStore, OperatorStoreService } from './operator-store.service';

describe('OperatorStoreService', () => {
  let gets: Subject<{ store: AdminStore }>[];
  let posts: Subject<{ store: AdminStore }>[];
  let service: OperatorStoreService;

  const store = (id: string, feePercent = 2.5): AdminStore =>
    ({
      id,
      merchantId: 'merchant-1',
      name: `Loja ${id}`,
      slug: id,
      isActive: true,
      liveStatus: 'APPROVED',
      commercialTerms: {
        PIX: { feePercent, feeFixed: 0, releaseDays: 1 },
        CREDIT_CARD: { feePercent: 3.99, feeFixed: 39, releaseDays: 30 },
      },
    }) as AdminStore;

  beforeEach(() => {
    gets = [];
    posts = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ApiClientService,
          useValue: {
            get: () => {
              const response = new Subject<{ store: AdminStore }>();
              gets.push(response);
              return response.asObservable();
            },
            post: () => {
              const response = new Subject<{ store: AdminStore }>();
              posts.push(response);
              return response.asObservable();
            },
          },
        },
      ],
    });
    service = TestBed.inject(OperatorStoreService);
  });

  it('a loja aberta é a última pedida, mesmo que a anterior responda depois', () => {
    service.loadStore('store-a');
    service.loadStore('store-b');

    gets[1].next({ store: store('store-b') });
    gets[0].next({ store: store('store-a') });

    expect(service.store()?.id).toBe('store-b');
  });

  it('salvar a condição de uma loja não troca a loja que a tela já abriu', async () => {
    service.loadStore('store-a');
    gets[0].next({ store: store('store-a') });

    const saving = firstValueFrom(
      service.updateCommercialTerms('store-a', {
        commercialTerms: store('store-a', 3).commercialTerms,
        reason: 'renegociado',
      }),
    );

    // A paleta levou o operador para outra loja antes da resposta.
    service.loadStore('store-b');
    gets[1].next({ store: store('store-b') });

    posts[0].next({ store: store('store-a', 3) });
    await saving;

    expect(service.store()?.id).toBe('store-b');
    expect(service.store()?.commercialTerms.PIX.feePercent).toBe(2.5);
  });
});
