import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutSession, PaymentStatus } from '@/types/checkout';
import { fetchCheckoutSession } from '@/lib/api-client';
import { StatusPoller } from './StatusPoller';

vi.mock('@/lib/api-client', () => ({
  fetchCheckoutSession: vi.fn(),
}));

const fetchSession = vi.mocked(fetchCheckoutSession);

function session(
  status: CheckoutSession['status'],
  paymentStatus?: PaymentStatus,
): CheckoutSession {
  return {
    id: 'cs_1',
    amount: 1000,
    currency: 'BRL',
    description: null,
    items: [],
    customerCollectionMode: 'GUEST',
    customerInputState: { hasDocument: false, hasName: false, hasEmail: false },
    status,
    expiresAt: '2026-12-04T12:30:00.000Z',
    store: { name: 'Loja' },
    paymentId: paymentStatus ? 'pay_1' : null,
    payment: paymentStatus
      ? {
          id: 'pay_1',
          amount: 1000,
          currency: 'BRL',
          status: paymentStatus,
          environment: 'TEST',
          expiresAt: '2026-12-04T12:30:00.000Z',
          createdAt: '2026-12-04T12:00:00.000Z',
        }
      : undefined,
    successUrl: null,
    cancelUrl: null,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchSession.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('StatusPoller', () => {
  it('consulta a sessao no intervalo e entrega a versao nova', async () => {
    const updated = session('COMPLETED', 'PENDING');
    fetchSession.mockResolvedValue(updated);
    const onSessionChange = vi.fn();

    render(
      <StatusPoller
        token="tok"
        session={session('OPEN')}
        intervalMs={1000}
        onSessionChange={onSessionChange}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(fetchSession).toHaveBeenCalledWith('tok');
    expect(onSessionChange).toHaveBeenCalledWith(updated);
  });

  it('nao troca a sessao quando a consulta falha', async () => {
    fetchSession.mockResolvedValue(null);
    const onSessionChange = vi.fn();

    render(
      <StatusPoller
        token="tok"
        session={session('OPEN')}
        intervalMs={1000}
        onSessionChange={onSessionChange}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(fetchSession).toHaveBeenCalledTimes(3);
    expect(onSessionChange).not.toHaveBeenCalled();
  });

  it.each<[string, CheckoutSession]>([
    ['sessao expirada', session('EXPIRED')],
    ['pagamento confirmado', session('COMPLETED', 'CONFIRMED')],
    ['pagamento falho', session('COMPLETED', 'FAILED')],
  ])('para de consultar com %s', async (_label, terminal) => {
    render(
      <StatusPoller token="tok" session={terminal} intervalMs={1000} onSessionChange={vi.fn()} />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(fetchSession).not.toHaveBeenCalled();
  });

  it('para de consultar quando a sessao recebida vira terminal', async () => {
    const onSessionChange = vi.fn();
    const { rerender } = render(
      <StatusPoller
        token="tok"
        session={session('COMPLETED', 'PENDING')}
        intervalMs={1000}
        onSessionChange={onSessionChange}
      />,
    );
    fetchSession.mockResolvedValue(session('COMPLETED', 'CONFIRMED'));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(fetchSession).toHaveBeenCalledTimes(1);

    rerender(
      <StatusPoller
        token="tok"
        session={session('COMPLETED', 'CONFIRMED')}
        intervalMs={1000}
        onSessionChange={onSessionChange}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(fetchSession).toHaveBeenCalledTimes(1);
  });

  it('API fora num intervalo nao derruba o polling', async () => {
    fetchSession.mockRejectedValueOnce(new Error('503'));
    fetchSession.mockResolvedValueOnce(session('COMPLETED', 'CONFIRMED'));
    const onSessionChange = vi.fn();

    render(
      <StatusPoller
        token="tok"
        session={session('COMPLETED', 'PENDING')}
        intervalMs={1000}
        onSessionChange={onSessionChange}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(onSessionChange).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(onSessionChange).toHaveBeenCalledWith(session('COMPLETED', 'CONFIRMED'));
  });
});

