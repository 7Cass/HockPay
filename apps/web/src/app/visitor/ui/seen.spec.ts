import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Seen } from './seen';

@Component({ imports: [Seen], template: '<p appSeen>Quebre</p>' })
class Page {}

describe('Seen', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function render() {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(Page);
    await fixture.whenStable();
    const seen = () =>
      (fixture.nativeElement as HTMLElement).querySelector('p')!.classList.contains('is-seen');
    return { fixture, seen };
  }

  it('marks the element once it is on screen, and leaves it marked', async () => {
    let tell = (_isIntersecting: boolean) => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(notify: (entries: { isIntersecting: boolean }[]) => void) {
          tell = (isIntersecting) => notify([{ isIntersecting }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    const { fixture, seen } = await render();
    tell(false);
    expect(seen()).toBe(false);

    tell(true);
    await fixture.whenStable();
    expect(seen()).toBe(true);
  });

  it('does not wait where nothing can tell', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);

    const { fixture, seen } = await render();
    await fixture.whenStable();

    expect(seen()).toBe(true);
  });
});
