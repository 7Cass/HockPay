'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Clock } from 'lucide-react';
import { getRemainingSeconds, formatTimeRemaining } from '@/lib/formatters';

interface TimerProps {
  expiresAt: string | null;
  onExpire?: () => void;
}

const noopSubscribe = () => () => {};

/**
 * `true` so no cliente, depois da hidratacao. O servidor nao sabe a hora do
 * comprador, entao o contador so aparece no cliente, sem mismatch de hidratacao.
 */
function useIsClient(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

export function Timer({ expiresAt, onExpire }: TimerProps) {
  const isClient = useIsClient();
  // O tick so existe para re-renderizar a cada segundo; o tempo restante e
  // calculado no render a partir do relogio, e nao guardado em estado.
  const [, setTick] = useState(0);
  const remaining = getRemainingSeconds(expiresAt);
  const hasExpiration = remaining !== null;
  const expired = remaining === 0;

  // Quem chama passa `onExpire` inline, com identidade nova a cada render.
  // Guardar a ultima versao num ref evita recriar o intervalo a cada render e
  // garante que o callback dispare uma vez por expiracao, nao a cada segundo.
  const onExpireRef = useRef(onExpire);
  useEffect(() => {
    onExpireRef.current = onExpire;
  });

  useEffect(() => {
    if (!hasExpiration || expired) {
      return;
    }

    const interval = setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => clearInterval(interval);
  }, [expiresAt, hasExpiration, expired]);

  useEffect(() => {
    if (expired) {
      onExpireRef.current?.();
    }
  }, [expired]);

  if (!isClient) {
    return (
      <div className="flex items-center gap-2 text-gray-700 h-[28px]">
        {/* Placeholder para evitar layout shift */}
      </div>
    );
  }

  if (remaining === null) {
    return (
      <div className="flex items-center gap-2 text-gray-700">
        <Clock className="w-5 h-5" />
        <span className="font-medium">Sem expiração</span>
      </div>
    );
  }

  // Zerar o relógio local não encerra nada: quem diz se expirou é o servidor,
  // e a página pergunta a ele em `onExpire`.
  if (remaining === 0) {
    return (
      <div className="flex items-center gap-2 text-gray-600">
        <Clock className="w-5 h-5" />
        <span className="font-medium">Verificando pagamento...</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-gray-700">
      <Clock className="w-5 h-5" />
      <span className="font-mono text-xl font-bold">{formatTimeRemaining(remaining)}</span>
    </div>
  );
}
