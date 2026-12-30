import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of, timeout } from 'rxjs';
import { ApiClientService } from './api-client.service';

/** Mais que isso, para quem espera a tela, é o mesmo que não responder. */
const PATIENCE = 4000;

/**
 * Se a API está pronta: no ar, e com o banco respondendo. A rota é pública:
 * atende quem nunca entrou, e a resposta não diz nada de quem perguntou.
 */
@Injectable({ providedIn: 'root' })
export class ApiHealthService {
  private readonly api = inject(ApiClientService);

  answers(): Observable<boolean> {
    return this.api.get('/health/ready').pipe(
      timeout(PATIENCE),
      map(() => true),
      catchError(() => of(false)),
    );
  }
}
