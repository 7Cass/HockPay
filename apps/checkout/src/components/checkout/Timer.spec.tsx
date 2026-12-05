import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Timer } from './Timer';

const NOW = new Date('2026-12-04T12:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function inSeconds(seconds: number): string {
  return new Date(NOW.getTime() + seconds * 1000).toISOString();
}

describe('Timer', () => {
  it('mostra o tempo restante e anda a cada segundo', () => {
    render(<Timer expiresAt={inSeconds(65)} />);
    expect(screen.getByText('01:05')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('01:04')).toBeTruthy();
  });

  it('avisa a expiracao uma vez so, mesmo com callback novo a cada render', () => {
    const onExpire = vi.fn();
    const { rerender } = render(<Timer expiresAt={inSeconds(2)} onExpire={() => onExpire()} />);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByText('Verificando pagamento...')).toBeTruthy();

    // O pai re-renderiza com outra arrow function, como fazem CheckoutPage e
    // PaymentLinkPage. Isso nao pode disparar a expiracao de novo.
    rerender(<Timer expiresAt={inSeconds(-1)} onExpire={() => onExpire()} />);
    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('dispara a expiracao ao montar ja expirado', () => {
    const onExpire = vi.fn();
    render(<Timer expiresAt={inSeconds(-30)} onExpire={onExpire} />);

    expect(screen.getByText('Verificando pagamento...')).toBeTruthy();
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('nao conta nada quando nao ha expiracao', () => {
    const onExpire = vi.fn();
    render(<Timer expiresAt={null} onExpire={onExpire} />);

    expect(screen.getByText('Sem expiração')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(onExpire).not.toHaveBeenCalled();
  });
});
