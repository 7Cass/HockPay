import { Component, ElementRef, Injector, afterNextRender, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { OrganicBlob } from '../../ui/organic-blob/organic-blob';
import { MOODS, MoodName, blobPath } from '../../motion/blob';
import { arrival } from '../../ui/arrival';
import { applyNightChrome } from '../../ui/night-chrome';
import { AuthStage } from './auth-stage';

/** The page takes the color of how the request ended; bone while it hasn't. */
const ACCENTS: Partial<Record<MoodName, string>> = {
  confirmed: 'var(--color-ok-bright)',
  failed: 'var(--color-bad-bright)',
};

/**
 * The shell around login and register, in the landing's night: the organism
 * on one side acting out the request the form on the other side is building.
 */
@Component({
  selector: 'app-auth-layout',
  imports: [RouterOutlet, RouterLink, OrganicBlob],
  providers: [AuthStage],
  templateUrl: './auth-layout.html',
  styleUrl: './auth-layout.css',
})
export class AuthLayout {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);

  protected readonly stage = inject(AuthStage);
  protected readonly accent = computed(() => ACCENTS[this.stage.mood()] ?? 'var(--color-bone)');

  /** The brand: a small organism, still, in the page's color. */
  protected readonly mark = blobPath(MOODS.confirmed, 0.8, 11);

  constructor() {
    applyNightChrome();
  }

  /**
   * Quem vem do fim da landing traz a rolagem de lá, e cairia no meio do formulário.
   * O link que trouxe a pessoa ficou na tela de antes: o teclado e o leitor de tela
   * recomeçam no título desta.
   */
  protected arrive(): void {
    scrollTo({ top: 0, behavior: 'instant' });
    if (arrival(this.router) === 'address') return;
    afterNextRender(() => this.host.querySelector('h1')?.focus({ preventScroll: true }), {
      injector: this.injector,
    });
  }
}
