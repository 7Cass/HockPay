import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CheckoutPaymentMethod,
  CheckoutSession,
  Environment,
  PaymentStatus,
} from '@/types/checkout';
import { fetchCheckoutSession, fulfillCheckoutSession } from '@/lib/api-client';
import { CheckoutPage } from './CheckoutPage';

vi.mock('@/lib/api-client', () => ({
  fetchCheckoutSession: vi.fn(),
  fulfillCheckoutSession: vi.fn(),
  simulatePayment: vi.fn(),
}));

const fetchSession = vi.mocked(fetchCheckoutSession);
const fulfill = vi.mocked(fulfillCheckoutSession);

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
    environment: 'TEST',
    paymentMethods: ['PIX'],
    store: { name: 'Loja' },
    paymentId: 'pay_1',
    payment: {
      id: 'pay_1',
      amount: 1000,
      currency: 'BRL',
      status: paymentStatus,
      environment: 'TEST',
      paymentMethod: 'PIX',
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

/** Sessao aberta, esperando o comprador escolher e pagar. */
function openSession(
  paymentMethods: CheckoutPaymentMethod[],
  environment: Environment = 'TEST',
): CheckoutSession {
  return {
    id: 'cs_1',
    amount: 10000,
    currency: 'BRL',
    description: 'Camiseta',
    items: [],
    customerCollectionMode: 'GUEST',
    customerInputState: { hasDocument: false, hasName: false, hasEmail: false },
    status: 'OPEN',
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    environment,
    paymentMethods,
    store: { name: 'Loja' },
    paymentId: null,
    successUrl: null,
    cancelUrl: null,
  };
}

const FUTURE_YY = String((new Date().getFullYear() + 3) % 100).padStart(2, '0');

function cardPayment(status: PaymentStatus, last4: string, declineReason?: string) {
  return {
    id: `pay_${last4}`,
    amount: 10000,
    currency: 'BRL',
    status,
    environment: 'TEST' as const,
    paymentMethod: 'CREDIT_CARD' as const,
    card: { brand: 'VISA' as const, last4, expMonth: 12, expYear: 2000 + Number(FUTURE_YY) },
    ...(declineReason ? { declineReason } : {}),
    createdAt: '2026-12-10T12:00:00.000Z',
  };
}

function fillCard(number: string, expiry = `12/${FUTURE_YY}`, cvc = '123', holder = 'ANA RIBEIRO') {
  fireEvent.change(screen.getByLabelText('Número do cartão'), { target: { value: number } });
  fireEvent.change(screen.getByLabelText('Validade (MM/AA)'), { target: { value: expiry } });
  fireEvent.change(screen.getByLabelText('CVV'), { target: { value: cvc } });
  fireEvent.change(screen.getByLabelText('Nome do titular'), { target: { value: holder } });
}

async function submitCard() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Pagar com cartão' }));
  });
}

beforeEach(() => {
  fetchSession.mockReset();
  fulfill.mockReset();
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

describe('CheckoutPage com cartao', () => {
  it('sessao so de Pix nao mostra escolha de metodo nem formulario de cartao', () => {
    render(<CheckoutPage initialSession={openSession(['PIX'])} token="tok" />);

    expect(screen.queryByRole('radiogroup', { name: 'Forma de pagamento' })).toBeNull();
    expect(screen.queryByLabelText('Número do cartão')).toBeNull();
    expect(screen.getByRole('button', { name: 'Gerar Pix' })).toBeTruthy();
  });

  it('sessao com Pix e cartao mostra a escolha, e o cartao abre o formulario', () => {
    render(<CheckoutPage initialSession={openSession(['PIX', 'CREDIT_CARD'])} token="tok" />);

    const choice = screen.getByRole('radiogroup', { name: 'Forma de pagamento' });
    fireEvent.click(within(choice).getByRole('radio', { name: 'Cartão de crédito' }));

    expect(screen.getByLabelText('Número do cartão')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Gerar Pix' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Pagar com cartão' })).toBeTruthy();
  });

  it('sessao so de cartao vai direto ao formulario, sem escolha', () => {
    render(<CheckoutPage initialSession={openSession(['CREDIT_CARD'])} token="tok" />);

    expect(screen.queryByRole('radiogroup', { name: 'Forma de pagamento' })).toBeNull();
    expect(screen.getByLabelText('Número do cartão')).toBeTruthy();
  });

  it('reconhece a Bandeira enquanto o comprador digita', () => {
    render(<CheckoutPage initialSession={openSession(['CREDIT_CARD'])} token="tok" />);

    fireEvent.change(screen.getByLabelText('Número do cartão'), { target: { value: '4242' } });
    expect(screen.getByText('Visa')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Número do cartão'), { target: { value: '5555 5555' } });
    expect(screen.getByText('Mastercard')).toBeTruthy();
  });

  it('avisa numero invalido, validade vencida e CVV curto antes de enviar', async () => {
    render(<CheckoutPage initialSession={openSession(['CREDIT_CARD'])} token="tok" />);

    fillCard('4242 4242 4242 4241', '01/20', '12');
    await submitCard();

    expect(screen.getByText('Número do cartão inválido.')).toBeTruthy();
    expect(screen.getByText('Cartão vencido.')).toBeTruthy();
    expect(screen.getByText('O CVV tem 3 dígitos.')).toBeTruthy();
    expect(fulfill).not.toHaveBeenCalled();
  });

  it('mostra a Recusa em portugues, deixa tentar outro cartao, e o aprovado vai direto ao confirmado sem QR', async () => {
    fulfill
      .mockResolvedValueOnce({
        success: true,
        sessionStatus: 'OPEN',
        payment: cardPayment('FAILED', '9995', 'insufficient_funds'),
      })
      .mockResolvedValueOnce({
        success: true,
        sessionStatus: 'COMPLETED',
        payment: cardPayment('CONFIRMED', '4242'),
      });
    render(<CheckoutPage initialSession={openSession(['PIX', 'CREDIT_CARD'])} token="tok" />);
    fireEvent.click(screen.getByRole('radio', { name: 'Cartão de crédito' }));

    fillCard('4000 0000 0000 9995');
    await submitCard();

    expect(fulfill).toHaveBeenCalledWith(
      'tok',
      {},
      {
        paymentMethod: 'CREDIT_CARD',
        card: {
          number: '4000000000009995',
          expMonth: 12,
          expYear: 2000 + Number(FUTURE_YY),
          cvc: '123',
          holderName: 'ANA RIBEIRO',
        },
      },
    );
    expect(screen.getByRole('alert').textContent).toContain('Saldo insuficiente');
    expect(screen.getByRole('button', { name: 'Pagar com Pix' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tentar outro cartão' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByLabelText('Número do cartão') as HTMLInputElement).value).toBe('');

    fillCard('4242 4242 4242 4242');
    await submitCard();

    expect(screen.getByText('Pagamento Confirmado!')).toBeTruthy();
    expect(screen.getByText(/Visa final 4242/)).toBeTruthy();
    expect(screen.queryByText(/Copiar/i)).toBeNull();
    expect(screen.queryByText(/^\d{2}:\d{2}$/)).toBeNull();
  });

  it('depois da Recusa, o comprador troca para Pix', async () => {
    fulfill.mockResolvedValueOnce({
      success: true,
      sessionStatus: 'OPEN',
      payment: cardPayment('FAILED', '0127', 'incorrect_cvc'),
    });
    render(<CheckoutPage initialSession={openSession(['PIX', 'CREDIT_CARD'])} token="tok" />);
    fireEvent.click(screen.getByRole('radio', { name: 'Cartão de crédito' }));
    fillCard('4000 0000 0000 0127');
    await submitCard();
    expect(screen.getByRole('alert').textContent).toContain('CVV incorreto');

    fireEvent.click(screen.getByRole('button', { name: 'Pagar com Pix' }));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Gerar Pix' })).toBeTruthy();
  });

  it('sessao so de cartao nao oferece Pix depois da Recusa', async () => {
    fulfill.mockResolvedValueOnce({
      success: true,
      sessionStatus: 'OPEN',
      payment: cardPayment('FAILED', '0002', 'generic_decline'),
    });
    render(<CheckoutPage initialSession={openSession(['CREDIT_CARD'])} token="tok" />);
    fillCard('4000 0000 0000 0002');
    await submitCard();

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tentar outro cartão' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pagar com Pix' })).toBeNull();
  });

  it('o link Cartoes de teste mostra o catalogo, sem "simulado" no TEST', () => {
    render(<CheckoutPage initialSession={openSession(['CREDIT_CARD'])} token="tok" />);

    fireEvent.click(screen.getByRole('button', { name: 'Cartões de teste' }));

    const catalog = screen.getByRole('region', { name: 'Cartões de teste' });
    expect(within(catalog).getByText('4242 4242 4242 4242')).toBeTruthy();
    expect(within(catalog).getByText('5555 5555 5555 4444')).toBeTruthy();
    expect(within(catalog).getByText('4000 0000 0000 9995')).toBeTruthy();
    expect(within(catalog).getAllByText('Aprovado')).toHaveLength(2);
    expect(within(catalog).getByText('Saldo insuficiente')).toBeTruthy();
    // O que contesta aprova, e o rotulo avisa que a Disputa vem depois.
    const contested = within(catalog).getByText('4000 0000 0000 0259').closest('li')!;
    expect(within(contested).getByText('Visa')).toBeTruthy();
    expect(within(contested).getByText('Aprovado, contestado em 2 min')).toBeTruthy();
    expect(within(catalog).queryByText(/simulado/i)).toBeNull();
  });

  it('no LIVE os Cartoes de teste vem com o rotulo "simulado"', () => {
    render(
      <CheckoutPage initialSession={openSession(['PIX', 'CREDIT_CARD'], 'LIVE')} token="tok" />,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Cartão de crédito' }));

    fireEvent.click(screen.getByRole('button', { name: 'Cartões de teste' }));

    const catalog = screen.getByRole('region', { name: 'Cartões de teste' });
    expect(within(catalog).getByText(/simulado/i)).toBeTruthy();
  });
});
