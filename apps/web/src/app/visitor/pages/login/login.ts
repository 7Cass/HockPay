import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';

import { AuthService, apiErrorMessage } from '../../domain/api-contracts';
import { API_BROKEN, API_SILENT } from '../../domain/api-examples';
import { apiPulse } from '../../ui/api-pulse';
import { handedOver } from '../../ui/arrival';
import { Reveal } from '../../ui/reveal';
import { AuthStage } from '../../layouts/auth-layout/auth-stage';
import { firstError } from '../first-error';

type FieldName = 'email' | 'password';

@Component({
  selector: 'app-login',
  imports: [RouterLink, ReactiveFormsModule, Reveal],
  templateUrl: './login.html',
  styleUrl: '../auth-form.css',
})
export class Login {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly stage = inject(AuthStage);
  private readonly form = viewChild.required<ElementRef<HTMLElement>>('form');
  private readonly toFirstError = firstError(this.form);

  /** Asked before anyone types: `false` once the API on this computer did not answer. */
  protected readonly apiUp = apiPulse();
  protected readonly silent = API_SILENT;
  protected readonly isLoading = signal(false);
  protected readonly showPassword = signal(false);
  /** What the server said when it refused, kept on screen until the form changes. */
  protected readonly failure = signal('');
  /** Arrived straight from register: the e-mail is already filled in, and the page says so. */
  protected readonly justCreated = signal(false);
  /** Was on the way to the panel, and the server said the session is over. */
  protected readonly ended = signal(false);

  protected readonly loginForm = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  constructor() {
    this.stage.open('Sessão', 'POST /auth/login');

    const { ended, email: created } = handedOver(this.router);
    this.ended.set(ended === true);
    if (typeof created === 'string' && created) {
      this.loginForm.patchValue({ email: created });
      this.justCreated.set(true);
      this.stage.draft(created);
    }

    this.loginForm.valueChanges.pipe(takeUntilDestroyed()).subscribe(({ email, password }) => {
      if (this.isLoading()) return;
      this.failure.set('');
      this.stage.draft(email || (password ? '••••••' : ''));
    });
  }

  /** A field only turns red once the visitor has left it (or tried to submit). */
  protected showError(name: FieldName): boolean {
    const control = this.loginForm.get(name);
    return !!control && control.invalid && control.touched;
  }

  protected togglePassword(): void {
    this.showPassword.update((visible) => !visible);
  }

  protected onSubmit(): void {
    if (this.isLoading()) return;

    if (this.loginForm.invalid) {
      this.loginForm.markAllAsTouched();
      this.toFirstError();
      this.stage.settle({
        ok: false,
        status: 400,
        state: 'INVALID',
        event: 'session.invalid',
        note: 'revise os campos marcados',
      });
      return;
    }

    this.isLoading.set(true);
    this.failure.set('');
    this.stage.send('session.requested');
    const { email, password } = this.loginForm.getRawValue();

    this.authService.login({ email: email!, password: password! }).subscribe({
      next: () => {
        this.stage.settle({
          ok: true,
          status: 200,
          state: 'AUTHORIZED',
          event: 'session.created',
          note: 'abrindo o painel',
        });
        setTimeout(() => this.router.navigate(['/dashboard']), this.stage.linger());
      },
      error: (err: HttpErrorResponse) => {
        this.isLoading.set(false);
        const raw = apiErrorMessage(err);
        // A API responde em inglês; quem está entrando lê em português. O
        // texto cru do servidor fica no log do palco, que é para devs.
        const message =
          err.status === 401
            ? 'e-mail ou senha incorretos'
            : err.status >= 500
              ? API_BROKEN
              : raw || (err.status === 0 ? API_SILENT : 'não foi possível entrar');
        this.failure.set(message);
        this.stage.settle({
          ok: false,
          status: err.status,
          state: 'DENIED',
          event: 'session.denied',
          note: raw || message,
        });
      },
    });
  }
}
