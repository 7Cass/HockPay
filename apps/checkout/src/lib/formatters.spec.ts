import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatCurrency,
  formatTimeRemaining,
  getRemainingSeconds,
} from './formatters';

describe('formatCurrency', () => {
  it('formata centavos como reais', () => {
    // Intl usa espaco nao separavel entre o simbolo e o valor.
    expect(formatCurrency(123456)).toBe('R$ 1.234,56');
  });

  it('nao perde centavos em valores pequenos', () => {
    expect(formatCurrency(1)).toBe('R$ 0,01');
  });
});

describe('getRemainingSeconds', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('conta os segundos ate a expiracao', () => {
    expect(getRemainingSeconds('2026-12-04T12:01:30.000Z')).toBe(90);
  });

  it('nunca fica negativo depois de expirar', () => {
    expect(getRemainingSeconds('2026-12-04T11:59:00.000Z')).toBe(0);
  });

  it('devolve null sem expiracao ou com data invalida', () => {
    expect(getRemainingSeconds(null)).toBeNull();
    expect(getRemainingSeconds(undefined)).toBeNull();
    expect(getRemainingSeconds('nao-e-data')).toBeNull();
  });
});

describe('formatTimeRemaining', () => {
  it('formata como MM:SS com zero a esquerda', () => {
    expect(formatTimeRemaining(0)).toBe('00:00');
    expect(formatTimeRemaining(65)).toBe('01:05');
    expect(formatTimeRemaining(30 * 60)).toBe('30:00');
  });
});
