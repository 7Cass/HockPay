import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthLayout } from './auth-layout';

@Component({ template: '' })
class Landing {}

@Component({ template: `<h1 tabindex="-1">Entrar</h1>` })
class SignIn {}

describe('AuthLayout', () => {
  beforeEach(() => vi.stubGlobal('scrollTo', vi.fn()));
  afterEach(() => vi.unstubAllGlobals());

  async function open(path: string) {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          { path: '', pathMatch: 'full', component: Landing },
          { path: '', component: AuthLayout, children: [{ path: 'login', component: SignIn }] },
        ]),
      ],
    });
    const harness = await RouterTestingHarness.create(path);
    document.body.append(harness.fixture.nativeElement as HTMLElement);
    return harness;
  }

  it('starts whoever came by a link at the title of the new screen', async () => {
    const harness = await open('/');

    await harness.navigateByUrl('/login');
    await harness.fixture.whenStable();

    expect(document.activeElement?.textContent).toBe('Entrar');
  });

  it('leaves the keyboard alone for who opened the address', async () => {
    const harness = await open('/login');
    await harness.fixture.whenStable();

    expect(document.activeElement).toBe(document.body);
  });
});
