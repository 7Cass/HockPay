import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, DOCUMENT, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { apiPulse } from './api-pulse';

@Component({ template: '' })
class Page {
  readonly up = apiPulse();
}

describe('apiPulse', () => {
  afterEach(() => vi.useRealTimers());

  async function open(hostname: string) {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    // Só o endereço muda: o resto do documento é o de verdade.
    const elsewhere = new Proxy(document, {
      get: (target, key) => {
        if (key === 'location') return { hostname };
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? (value.bind(target) as unknown) : value;
      },
    });
    if (hostname !== location.hostname) TestBed.overrideProvider(DOCUMENT, { useValue: elsewhere });

    const fixture = TestBed.createComponent(Page);
    await fixture.whenStable();
    vi.useFakeTimers();
    const http = TestBed.inject(HttpTestingController);
    const asked = () => http.match((request) => request.url.endsWith('/health/ready'));
    /** Responde o que estiver no ar que a API está fora, e diz quantas perguntas eram. */
    const refuse = () => {
      const requests = asked();
      requests.forEach((request) => request.error(new ProgressEvent('error')));
      return requests.length;
    };
    return { fixture, page: fixture.componentInstance, asked, refuse };
  }

  it('says nothing until the API answers, and then that it is up', async () => {
    const { page, asked } = await open('localhost');
    const [request] = asked();
    expect(page.up()).toBeNull();

    request.flush({ status: 'ok' });

    expect(page.up()).toBe(true);
    dispatchEvent(new Event('focus'));
    vi.advanceTimersByTime(60_000);
    expect(asked()).toHaveLength(0);
  });

  it('asks once, however many parts of the page want to know', async () => {
    const { page, asked } = await open('localhost');
    const another = TestBed.createComponent(Page);
    another.detectChanges();

    const requests = asked();
    expect(requests).toHaveLength(1);
    requests[0].error(new ProgressEvent('error'));

    expect([page.up(), another.componentInstance.up()]).toEqual([false, false]);
  });

  it('notices by itself that the API came up', async () => {
    const { page, asked, refuse } = await open('localhost');
    refuse();
    vi.advanceTimersByTime(5000);
    expect(refuse()).toBe(1);

    vi.advanceTimersByTime(5000);
    asked()[0].flush({ status: 'ok' });

    expect(page.up()).toBe(true);
  });

  it('asks less after a while, and at once when the reader comes back from the terminal', async () => {
    const { page, asked, refuse } = await open('localhost');
    let questions = 0;
    const goOn = (seconds: number) => {
      for (let i = 0; i < seconds; i += 5) {
        questions += refuse();
        vi.advanceTimersByTime(5000);
      }
      return questions;
    };
    expect(goOn(180)).toBe(36);
    expect(goOn(60)).toBe(39);

    dispatchEvent(new Event('focus'));
    asked()[0].flush({ status: 'ok' });
    expect(page.up()).toBe(true);
  });

  it('rests while the page is behind another one', async () => {
    const { page, asked, refuse } = await open('localhost');
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    for (let i = 0; i < 40; i++) {
      refuse();
      vi.advanceTimersByTime(5000);
    }
    vi.advanceTimersByTime(60_000);
    expect(asked()).toHaveLength(0);

    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    asked()[0].flush({ status: 'ok' });
    expect(page.up()).toBe(true);
    hidden.mockRestore();
  });

  it('stops asking once nobody on screen wants the answer', async () => {
    const { fixture, asked, refuse } = await open('localhost');
    refuse();

    fixture.destroy();
    vi.advanceTimersByTime(60_000);
    dispatchEvent(new Event('focus'));

    expect(asked()).toHaveLength(0);
  });

  it('asks nothing for a page that came from somewhere else', async () => {
    const { page, asked } = await open('hockpay.example');

    expect(asked()).toHaveLength(0);
    expect(page.up()).toBeNull();
  });
});
