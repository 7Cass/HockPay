'use client';

import { useEffect, useRef } from 'react';
import { fetchCheckoutSession } from '@/lib/api-client';
import type { CheckoutSession } from '@/types/checkout';
import { isTerminalStatus } from '@/types/checkout';

interface StatusPollerProps {
  token: string;
  session: CheckoutSession;
  intervalMs?: number;
  onSessionChange: (session: CheckoutSession) => void;
}

export function StatusPoller({
  token,
  session,
  intervalMs = 3000,
  onSessionChange,
}: StatusPollerProps) {
  const pollingRef = useRef<NodeJS.Timeout | null>(null);

  // Para de consultar quando a sessao expira ou o pagamento chega a um estado
  // terminal. Calculado fora do effect para que ele dependa so do booleano.
  const paymentCompleted =
    session.status === 'COMPLETED' &&
    Boolean(session.payment && isTerminalStatus(session.payment.status));
  const stopPolling = session.status === 'EXPIRED' || paymentCompleted;

  useEffect(() => {
    if (stopPolling) {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
      return;
    }

    pollingRef.current = setInterval(async () => {
      try {
        const s = await fetchCheckoutSession(token);
        if (s) {
          // Just trigger change, parent can handle pure state replacement
          onSessionChange(s);
        }
      } catch {
        // API fora por um instante: a tela segue como está e o próximo
        // intervalo tenta de novo.
      }
    }, intervalMs);

    return () => {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
      }
    };
  }, [token, stopPolling, intervalMs, onSessionChange]);

  return null;
}
