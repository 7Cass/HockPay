import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { sessionHint } from '../../domain/api-contracts';
import { openedAt } from '../opened-at.testing';
import { ApiShowcase } from './api-showcase';

/** As telas por onde quem acabou de se cadastrar passa até ter chave e webhook. */
const PANEL = ['data/session.ts', 'pages/api/api.html', 'pages/webhooks/webhooks.html']
  .map((file) => readFileSync(join(process.cwd(), 'src/app/merchant', file), 'utf8'))
  .join('\n');

describe('ApiShowcase', () => {
  afterEach(() => {
    vi.useRealTimers();
    sessionHint.forget();
  });

  async function render() {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    const fixture = TestBed.createComponent(ApiShowcase);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const health = TestBed.inject(HttpTestingController).expectOne((request) =>
      request.url.endsWith('/health/ready'),
    );
    /** O que o passo pede para rodar, à vista: o que está dobrado não conta. */
    const toRun = () => page.querySelector('.step > app-code-block pre')?.textContent;
    return { fixture, page, health, toRun };
  }

  it('sends the reader to buttons the panel really has', async () => {
    const { page } = await render();
    const named = [...page.querySelectorAll('.item b')].map((el) => el.textContent.trim());

    expect(named).toContain('Criar chave');
    expect(named.filter((label) => !PANEL.includes(label))).toEqual([]);
  });

  // O endereço dos testes é o do próprio computador.
  it('counts the first step as done once the API on this computer answers, and not before', async () => {
    const { fixture, page, health } = await render();
    expect(page.querySelector('.mark')).toBeNull();

    health.flush({ status: 'ok' });
    await fixture.whenStable();

    expect(page.querySelector('.mark')?.textContent).toContain('Este já está feito');
    expect(page.querySelector('.mark')?.textContent).toContain(location.host);
  });

  it('says so when the API is down, with what brings it back', async () => {
    const { fixture, page, health, toRun } = await render();

    health.error(new ProgressEvent('error'));
    await fixture.whenStable();

    expect(page.querySelector('.mark')?.textContent).toContain('a API não está no ar');
    // O projeto que abriu esta página segura as portas: subir outro por cima falharia.
    expect(page.querySelector('#subir')?.textContent).toContain('aperte Ctrl+C');
    expect(toRun()).toContain('pnpm run dev');
    expect(toRun()).not.toContain('git clone');
  });

  it('tells who does not see the page when the API comes back, and only then', async () => {
    const { fixture, page, health } = await render();
    const news = () => page.querySelector('[role="status"]')?.textContent;
    vi.useFakeTimers();
    health.error(new ProgressEvent('error'));
    fixture.detectChanges();
    expect(news()).toBe('');

    vi.advanceTimersByTime(5000);
    TestBed.inject(HttpTestingController)
      .expectOne((request) => request.url.endsWith('/health/ready'))
      .flush({ status: 'ok' });
    fixture.detectChanges();

    expect(news()).toBe('A API respondeu. O passo 1 está feito.');
  });

  it('counts the account as done for who already signed in from this browser', async () => {
    sessionHint.remember();
    const { page } = await render();
    const door = page.querySelector('.door a')!;

    expect(page.querySelector('#conta .mark')?.textContent).toContain('Este já está feito');
    expect(door.textContent).toContain('Abrir o painel');
    expect(door.getAttribute('href')).toBe('/dashboard');
  });

  it('sends whoever has the API down back to the first step before the sign-up', async () => {
    const { fixture, page, health } = await render();
    const door = () => page.querySelector('.door')?.textContent;
    expect(door()).toContain('Esta continua aqui');

    health.error(new ProgressEvent('error'));
    await fixture.whenStable();

    expect(door()).toContain('Primeiro o passo 1');
    expect(page.querySelector('.door a')?.getAttribute('href')).toBe('/register');
  });

  // O comando passa pela área de transferência: copiado depois da chave, ele a apagaria.
  it('has the command pasted before the key is created', async () => {
    const { page } = await render();
    const key = [...page.querySelectorAll('.item')].find((item) =>
      item.querySelector('dt')?.textContent.includes('Chave'),
    )!.textContent;

    expect(key.indexOf('Cole o comando')).toBeLessThan(key.indexOf('Criar chave'));
  });

  it('opens the desk from the address it teaches', async () => {
    const { page } = await render();
    const desk = page.querySelector('#operador .lp-in')!;

    expect(desk.textContent).toContain(`${location.host}/operator`);
    expect(desk.getAttribute('href')).toBe('/operator');
  });

  // Num celular, o CSS mostra só os títulos enquanto a lista está resumida.
  it('keeps what comes after the first step short where nobody can run it, until asked', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    openedAt('hockpay.example');
    const fixture = TestBed.createComponent(ApiShowcase);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    document.body.append(page);
    const brief = () => page.querySelector('.steps')!.classList.contains('is-brief');
    expect(brief()).toBe(true);

    page.querySelector<HTMLButtonElement>('.show-ahead')!.click();
    await fixture.whenStable();

    expect(brief()).toBe(false);
    expect(page.querySelector('.show-ahead')).toBeNull();
    expect(document.activeElement?.textContent).toContain('Crie a conta');
  });

  it('writes the second request for the ending that was picked', async () => {
    const { fixture, page } = await render();
    const second = () => page.querySelector('.pair > div app-code-block')?.textContent;
    expect(second()).toContain('/confirm');

    [...page.querySelectorAll<HTMLButtonElement>('.endings button')]
      .find((button) => button.textContent.trim() === 'Expirar')!
      .click();
    await fixture.whenStable();

    expect(second()).toContain('$ID/expire');
    expect(second()).toContain('200 EXPIRED');
  });
});
