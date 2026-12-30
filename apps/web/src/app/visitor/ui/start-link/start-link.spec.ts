import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { sessionHint } from '../../domain/api-contracts';
import { openedAt } from '../opened-at.testing';
import { StartLink } from './start-link';

describe('StartLink', () => {
  afterEach(() => sessionHint.forget());

  async function render(hostname: string) {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    openedAt(hostname);

    const fixture = TestBed.createComponent(StartLink);
    await fixture.whenStable();
    const offer = () => {
      const link = (fixture.nativeElement as HTMLElement).querySelector('a')!;
      return { says: link.textContent.trim(), goes: link.getAttribute('href') };
    };
    return { fixture, offer };
  }

  it('opens the sign-up where the project runs', async () => {
    const { offer } = await render('localhost');

    expect(offer()).toEqual({ says: 'Criar sandbox', goes: '/register' });
  });

  it('opens the panel for who already signed in from this browser', async () => {
    sessionHint.remember();
    const { offer } = await render('localhost');

    expect(offer()).toEqual({ says: 'Abrir o painel', goes: '/dashboard' });
  });

  it('takes who it cannot recognize for someone new', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('', 'SecurityError');
      },
      clear: () => undefined,
    });
    const { offer } = await render('localhost');

    expect(offer()).toEqual({ says: 'Criar sandbox', goes: '/register' });
    vi.unstubAllGlobals();
  });

  it('sends whoever has the API down to bring it up first, signed in or not', async () => {
    sessionHint.remember();
    const { fixture, offer } = await render('localhost');

    TestBed.inject(HttpTestingController)
      .expectOne((request) => request.url.endsWith('/health/ready'))
      .error(new ProgressEvent('error'));
    await fixture.whenStable();

    expect(offer()).toEqual({ says: 'Subir o projeto', goes: '/#subir' });
  });

  // A API do projeto responde em localhost: de outro endereço, o cadastro não teria com quem falar.
  it('teaches how to run it everywhere else', async () => {
    const { offer } = await render('hockpay.example');

    expect(offer()).toEqual({ says: 'Rodar no meu computador', goes: '/#subir' });
  });

  // Num celular o botão acima não teria o que fazer: o CSS mostra este no lugar dele.
  it('has the page sent to a computer, for who is not on one', async () => {
    const { fixture } = await render('hockpay.example');
    const sends = (fixture.nativeElement as HTMLElement).querySelector('app-send-link');

    expect(sends?.textContent).toContain('Enviar o link ao meu computador');
  });
});
