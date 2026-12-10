'use client';

import {
  CARD_BRAND_LABELS,
  detectCardBrand,
  type CardFormErrors,
  type CardFormValues,
} from '@/lib/cards';

interface CardPaymentFormProps {
  values: CardFormValues;
  errors: CardFormErrors;
  onChange: (values: CardFormValues) => void;
}

const inputClass =
  'w-full h-10 px-3 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500';

/** Numero, validade MM/AA, CVV e titular. A Bandeira aparece enquanto o comprador digita. */
export function CardPaymentForm({ values, errors, onChange }: CardPaymentFormProps) {
  const brand = detectCardBrand(values.number);
  const set = (field: keyof CardFormValues) => (e: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...values, [field]: e.target.value });

  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center justify-between mb-1">
          <label htmlFor="card-number" className="block text-sm font-medium text-gray-700">
            Número do cartão
          </label>
          {brand && (
            <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-xs font-semibold text-gray-700">
              {CARD_BRAND_LABELS[brand]}
            </span>
          )}
        </div>
        <input
          id="card-number"
          type="text"
          inputMode="numeric"
          autoComplete="cc-number"
          value={values.number}
          onChange={set('number')}
          className={inputClass}
          placeholder="4242 4242 4242 4242"
        />
        {errors.number && <p className="mt-1 text-sm text-red-600">{errors.number}</p>}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="card-expiry" className="block text-sm font-medium text-gray-700 mb-1">
            Validade (MM/AA)
          </label>
          <input
            id="card-expiry"
            type="text"
            inputMode="numeric"
            autoComplete="cc-exp"
            value={values.expiry}
            onChange={set('expiry')}
            className={inputClass}
            placeholder="12/30"
          />
          {errors.expiry && <p className="mt-1 text-sm text-red-600">{errors.expiry}</p>}
        </div>
        <div>
          <label htmlFor="card-cvc" className="block text-sm font-medium text-gray-700 mb-1">
            CVV
          </label>
          <input
            id="card-cvc"
            type="text"
            inputMode="numeric"
            autoComplete="cc-csc"
            value={values.cvc}
            onChange={set('cvc')}
            className={inputClass}
            placeholder="123"
          />
          {errors.cvc && <p className="mt-1 text-sm text-red-600">{errors.cvc}</p>}
        </div>
      </div>

      <div>
        <label htmlFor="card-holder" className="block text-sm font-medium text-gray-700 mb-1">
          Nome do titular
        </label>
        <input
          id="card-holder"
          type="text"
          autoComplete="cc-name"
          value={values.holderName}
          onChange={set('holderName')}
          className={inputClass}
          placeholder="Como está no cartão"
        />
        {errors.holderName && <p className="mt-1 text-sm text-red-600">{errors.holderName}</p>}
      </div>
    </div>
  );
}
