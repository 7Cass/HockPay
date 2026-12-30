import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { NgxMaskDirective, provideNgxMask } from 'ngx-mask';

import { MerchantService, apiErrorMessage } from '../../domain/api-contracts';
import {
  API_BROKEN,
  API_SILENT,
  SECOND_TEST_DOCUMENT,
  TEST_DOCUMENT,
} from '../../domain/api-examples';
import { apiPulse } from '../../ui/api-pulse';
import { Reveal } from '../../ui/reveal';
import { AuthStage } from '../../layouts/auth-layout/auth-stage';
import { firstError } from '../first-error';

type FieldName = 'name' | 'email' | 'document' | 'password' | 'confirmPassword';

/** O CPF de teste que a página sugere só serve uma vez. */
const TAKEN = `já existe conta com este e-mail ou com este documento. entre nela, ou troque os dois: outro CPF de teste é ${SECOND_TEST_DOCUMENT}`;

function passwordsMatchValidator(control: AbstractControl): ValidationErrors | null {
  const password: unknown = control.get('password')?.value;
  const confirmPassword: unknown = control.get('confirmPassword')?.value;
  return password && confirmPassword && password !== confirmPassword ? { noMatch: true } : null;
}

@Component({
  selector: 'app-register',
  imports: [RouterLink, ReactiveFormsModule, NgxMaskDirective, Reveal],
  providers: [provideNgxMask()],
  templateUrl: './register.html',
  styleUrl: '../auth-form.css',
})
export class Register {
  private readonly fb = inject(FormBuilder);
  private readonly merchantService = inject(MerchantService);
  private readonly router = inject(Router);
  private readonly stage = inject(AuthStage);
  private readonly form = viewChild.required<ElementRef<HTMLElement>>('form');
  private readonly toFirstError = firstError(this.form);

  protected readonly testDocument = TEST_DOCUMENT;
  /** Asked before anyone types: `false` once the API on this computer did not answer. */
  protected readonly apiUp = apiPulse();
  protected readonly silent = API_SILENT;
  protected readonly isLoading = signal(false);
  protected readonly showPassword = signal(false);
  /** What the server said when it refused, kept on screen until the form changes. */
  protected readonly failure = signal('');

  protected readonly registerForm = this.fb.group(
    {
      name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
      email: ['', [Validators.required, Validators.email]],
      document: ['', [Validators.required, Validators.minLength(11)]],
      password: ['', [Validators.required, Validators.minLength(8)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: passwordsMatchValidator },
  );

  constructor() {
    this.stage.open('Sandbox', 'POST /merchants');

    this.registerForm.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(({ name, email, document, password }) => {
        if (this.isLoading()) return;
        this.failure.set('');
        this.stage.draft(name || email || (document || password ? '••••••' : ''));
      });
  }

  /** A field only turns red once the visitor has left it (or tried to submit). */
  protected showError(name: FieldName): boolean {
    const control = this.registerForm.get(name);
    return !!control && control.invalid && control.touched;
  }

  /** The mismatch lives on the group, so it is reported under the confirmation field. */
  protected showMismatch(): boolean {
    const control = this.registerForm.get('confirmPassword');
    return !!control && control.touched && this.registerForm.hasError('noMatch');
  }

  protected togglePassword(): void {
    this.showPassword.update((visible) => !visible);
  }

  protected onSubmit(): void {
    if (this.isLoading()) return;

    if (this.registerForm.invalid) {
      this.registerForm.markAllAsTouched();
      this.toFirstError();
      this.stage.settle({
        ok: false,
        status: 400,
        state: 'INVALID',
        event: 'merchant.invalid',
        note: 'revise os campos marcados',
      });
      return;
    }

    this.isLoading.set(true);
    this.failure.set('');
    this.stage.send('merchant.requested');
    const { name, email, document, password } = this.registerForm.getRawValue();

    this.merchantService
      .create({ name: name!, email: email!, document: document!, password: password! })
      .subscribe({
        next: () => {
          this.stage.settle({
            ok: true,
            status: 201,
            state: 'CREATED',
            event: 'merchant.created',
            note: 'agora entre e crie a loja',
          });
          // O login abre com o e-mail preenchido; pelo estado da navegação, não pela URL.
          setTimeout(
            () => this.router.navigate(['/login'], { state: { email } }),
            this.stage.linger(),
          );
        },
        error: (err: HttpErrorResponse) => {
          this.isLoading.set(false);
          const raw = apiErrorMessage(err);
          // A API responde em inglês, e não diz qual dos dois se repetiu. O texto cru
          // do servidor fica no log do palco, que é para devs.
          const message =
            err.status === 409
              ? TAKEN
              : err.status >= 500
                ? API_BROKEN
                : raw || (err.status === 0 ? API_SILENT : 'não foi possível criar a conta');
          this.failure.set(message);
          this.stage.settle({
            ok: false,
            status: err.status,
            state: 'REJECTED',
            event: 'merchant.rejected',
            note: raw || message,
          });
        },
      });
  }
}
