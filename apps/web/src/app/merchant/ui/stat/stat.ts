import { Component, input } from '@angular/core';

import type { Tone } from '../../domain/tone';

/**
 * O número que a tela abre.
 *
 *   <mer-stat label="Disponível" value="R$ 88.152,37" note="Pronto para sacar" />
 *
 * O rótulo em caixa alta pequena, o número grande e tabular, e uma linha de
 * contexto embaixo — porque um número de dinheiro sem o que ele significa
 * obriga a abrir outra tela para saber se é bom ou ruim.
 *
 * O valor entra formatado: formatar dinheiro é decisão da tela (moeda, casas),
 * e um componente que recebe centavos e chuta o resto erra em LIVE.
 */
@Component({
  selector: 'mer-stat',
  standalone: true,
  template: `
    <p class="mer-overline">{{ label() }}</p>
    <p class="value mer-num">{{ value() }}</p>
    @if (delta(); as text) {
      <p class="delta" [attr.data-tone]="deltaTone()">
        {{ text }} <span class="delta-vs">vs. período anterior</span>
      </p>
    }
    @if (note(); as text) {
      <p class="note">{{ text }}</p>
    }
  `,
  styleUrl: './stat.css',
  host: { class: 'mer-stat', '[attr.data-tone]': 'tone()' },
})
export class MerStat {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly note = input<string>();

  /**
   * A variação contra o período anterior, **já escrita** ("+12%").
   *
   * Entra formatada pelo mesmo motivo que o valor: a conta vive em
   * `domain/deltas`, onde tem teste, e não num componente que recebe fração e
   * chuta o arredondamento. Ausente quando não há período comparável — que é
   * diferente de zero, e por isso o cartão simplesmente não mostra a linha em
   * vez de escrever "0%".
   */
  readonly delta = input<string | null>();

  readonly deltaTone = input<Tone | null>(null);

  /**
   * O tom do próprio número, para o valor que é um alarme por si (o
   * disponível negativo). Ausente na regra: número de dinheiro não ganha cor
   * só por existir.
   */
  readonly tone = input<Tone | null>(null);
}
