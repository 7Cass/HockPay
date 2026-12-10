'use client';

import { useState } from 'react';
import {
  CARD_BRAND_LABELS,
  TEST_CARDS,
  declineReasonLabel,
  groupCardNumber,
} from '@/lib/cards';
import type { Environment } from '@/types/checkout';

interface TestCardsCatalogProps {
  environment: Environment;
}

/**
 * O link "Cartoes de teste": so esses numeros funcionam no simulador. No LIVE
 * a lista leva o rotulo "simulado", para ninguem achar que paga de verdade.
 */
export function TestCardsCatalog({ environment }: TestCardsCatalogProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="text-sm">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="test-cards-catalog"
        onClick={() => setOpen((value) => !value)}
        className="text-blue-600 underline underline-offset-2 hover:text-blue-700"
      >
        Cartões de teste
      </button>

      {open && (
        <section
          id="test-cards-catalog"
          role="region"
          aria-label="Cartões de teste"
          className="mt-2 rounded-lg border border-gray-200 bg-gray-50 p-3"
        >
          <div className="mb-2 flex items-center gap-2">
            <p className="font-medium text-gray-800">Só estes números funcionam aqui.</p>
            {environment === 'LIVE' && (
              <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold uppercase text-amber-800">
                simulado
              </span>
            )}
          </div>
          <p className="mb-2 text-gray-600">
            {environment === 'LIVE'
              ? 'Ambiente LIVE do Hockpay: nenhum cartão real é cobrado. '
              : ''}
            Use qualquer CVV de 3 dígitos e uma validade futura.
          </p>
          <ul className="space-y-1">
            {TEST_CARDS.map((card) => (
              <li key={card.number} className="flex items-center justify-between gap-2">
                <span className="font-mono text-gray-900">{groupCardNumber(card.number)}</span>
                <span className="text-gray-500">{CARD_BRAND_LABELS[card.brand]}</span>
                <span className={card.declineReason ? 'text-red-700' : 'text-green-700'}>
                  {card.declineReason ? declineReasonLabel(card.declineReason) : 'Aprovado'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
