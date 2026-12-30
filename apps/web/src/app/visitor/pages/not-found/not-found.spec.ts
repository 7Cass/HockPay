import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NotFound } from './not-found';

describe('NotFound', () => {
  afterEach(() => history.replaceState(null, '', '/'));

  function render(address: string) {
    history.replaceState(null, '', address);
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(NotFound);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('says which address led nowhere, and where to go from it', () => {
    const page = render('/preços');

    expect(page.querySelector('.lp-lede')?.textContent).toContain('/preços');
    expect([...page.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual([
      '/',
      '/dashboard',
    ]);
  });

  it('shows a broken address as it came', () => {
    expect(render('/%E0%A4%A').querySelector('b')?.textContent).toBe('/%E0%A4%A');
  });
});
