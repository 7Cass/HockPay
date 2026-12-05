import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutSession, PaymentStatus } from '@/types/checkout';
import { fetchCheckoutSession } from '@/lib/api-client';
import { CheckoutPage } from './CheckoutPage';

vi.mock('@/lib/api-client', () => ({
  fetchCheckoutSession: vi.fn(),
  fulfillCheckoutSession: vi.fn(),
  simulatePayment: vi.fn(),
}));

const fetchSession = vi.mocked(fetchCheckoutSession);

function session(paymentStatus: PaymentStatus, expiresAt: string): CheckoutSession {
  return {
    id: 'cs_1',
    amount: 1000,
    currency: 'BRL',
    description: null,
    items: [],
    customerCollectionMode: 'GUEST',
    customerInputState: { hasDocument: false, hasName: false, hasEmail: false },
    status: 'COMPLETED',
    expiresAt,
    store: { name: 'Loja' },
    paymentId: 'pay_1',
    payment: {
      id: 'pay_1',
      amount: 1000,
      currency: 'BRL',
      status: paymentStatus,
      environment: 'TEST',
      pixCharge: {
        id: 'pix_1',
        status: 'OPEN',
        pixQrCode: '',
        pixCopyPaste: '000201',
        pixTxId: 'tx',
        expiresAt,
      },
      expiresAt,
      createdAt: '2026-12-04T12:00:00.000Z',
    },
    successUrl: null,
    cancelUrl: 'https://loja.example/carrinho',
  };
}

beforeEach(() => {
  fetchSession.mockReset();
});

afterEach(() => cleanup());

describe('CheckoutPage', () => {
  it('relogio zerado pergunta ao servidor em vez de declarar o Pix expirado', async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    // O comprador pagou no ultimo segundo; o polling ainda nao trouxe.
    fetchSession.mockResolvedValue(session('CONFIRMED', past));

    await act(async () => {
      render(<CheckoutPage initialSession={session('PENDING', past)} token="tok" />);
    });

    expect(fetchSession).toHaveBeenCalledWith('tok');
    expect(screen.getByText('Pagamento Confirmado!')).toBeTruthy();
    expect(screen.queryByText('Pagamento Expirado')).toBeNull();
  });

  it('pagamento estornado tem tela propria, sem QR Code para pagar de novo', () => {
    const future = new Date(Date.now() + 600_000).toISOString();

    render(<CheckoutPage initialSession={session('REFUNDED', future)} token="tok" />);

    expect(screen.getByText('Pagamento Estornado')).toBeTruthy();
    expect(screen.getAllByText('Estornado').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Copiar/i)).toBeNull();
  });
});
