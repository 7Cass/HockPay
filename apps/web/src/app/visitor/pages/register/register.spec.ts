import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SECOND_TEST_DOCUMENT } from '../../domain/api-examples';
import { AuthStage } from '../../layouts/auth-layout/auth-stage';
import { Register } from './register';

describe('Register', () => {
  /** Preenche tudo, envia, e devolve o que a tela disse da recusa da API. */
  async function refusedWith(code: string, message: string, status: number) {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        AuthStage,
      ],
    });
    const fixture = TestBed.createComponent(Register);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const fill = (id: string, value: string) => {
      const field = page.querySelector<HTMLInputElement>(`#${id}`)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
    };
    fill('name', 'Loja de teste');
    fill('email', 'voce@empresa.com');
    fill('document', '12345678909');
    fill('password', 'uma-senha-longa');
    fill('confirm-password', 'uma-senha-longa');

    page.querySelector('form')!.dispatchEvent(new Event('submit'));
    TestBed.inject(HttpTestingController)
      .expectOne((request) => request.url.endsWith('/merchants'))
      .flush({ error: { code, message } }, { status, statusText: code });
    await fixture.whenStable();
    return page.querySelector('.au-failure')?.textContent;
  }

  it('says what to change when the test CPF already has an account', async () => {
    const said = await refusedWith('MERCHANT_ALREADY_EXISTS', 'Merchant already exists', 409);

    expect(said).toContain('já existe conta');
    expect(said).toContain(SECOND_TEST_DOCUMENT);
  });

  it('says where to look when the API itself broke, and not what it says in English', async () => {
    const said = await refusedWith('DATABASE_ERROR', 'An unexpected database error occurred', 500);

    expect(said).toContain('o motivo está no terminal');
    expect(said).not.toContain('database');
  });
});
