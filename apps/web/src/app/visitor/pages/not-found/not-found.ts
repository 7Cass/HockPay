import { Component, DOCUMENT, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MOODS, blobPath } from '../../motion/blob';
import { applyNightChrome } from '../../ui/night-chrome';

/** An address that leads nowhere: says which one it was, and offers the ones that do. */
@Component({
  selector: 'app-not-found',
  imports: [RouterLink],
  template: `
    <main class="lp-page lost">
      <p class="brand">
        <svg class="mark" viewBox="-14 -14 28 28" aria-hidden="true">
          <path [attr.d]="mark" />
        </svg>
        hockpay
      </p>
      <h1 class="lp-h2">Esta página não existe.</h1>
      <p class="lp-lede">
        O endereço <b>{{ address }}</b> não leva a lugar nenhum. Confira se ele veio inteiro.
      </p>
      <div class="ways">
        <a routerLink="/" class="lp-pill lp-pill-lg">Ir para o início</a>
        <a routerLink="/dashboard" class="lp-link">Abrir o painel</a>
      </div>
    </main>
  `,
  styles: `
    .lost {
      display: grid;
      align-content: center;
      justify-items: start;
      gap: 1.4rem;
      min-height: 100svh;
      max-width: 90rem;
      margin-inline: auto;
      padding: 3rem clamp(1.25rem, 3vw, 2.5rem);
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      font-size: 1.3rem;
      font-weight: 700;
      font-variation-settings: 'wdth' 85;
      letter-spacing: -0.04em;
    }

    /* Vencido, como uma cobrança que ninguém pagou. */
    .mark {
      width: 2rem;
      margin-left: -0.4rem;
      fill: var(--color-warn-bright);
    }

    /* Um endereço comprido quebra onde der. */
    b {
      font-weight: 600;
      overflow-wrap: anywhere;
      color: var(--color-bone);
    }

    .ways {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.8rem 1.8rem;
      margin-top: 0.8rem;
    }
  `,
})
export class NotFound {
  protected readonly address = decoded(inject(DOCUMENT).location.pathname);
  protected readonly mark = blobPath(MOODS.expired, 0.8, 11);

  constructor() {
    applyNightChrome();
  }
}

/** As it was typed, accents and all. A broken escape is shown as it came. */
function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
