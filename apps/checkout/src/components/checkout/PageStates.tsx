import { AlertCircle, Clock, SearchX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

function State({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Card>
      <CardContent className="py-12">
        <div className="flex flex-col items-center text-center">
          {icon}
          <h2 className="text-2xl font-bold text-gray-900 mb-2">{title}</h2>
          {children}
        </div>
      </CardContent>
    </Card>
  );
}

export function NotFoundState({ title }: { title: string }) {
  return (
    <State icon={<SearchX className="w-16 h-16 text-gray-400 mb-4" />} title={title}>
      <p className="text-gray-600">Confira o link que a loja enviou.</p>
    </State>
  );
}

/** O link existe, mas o servidor não aceita mais pagamento por ele. */
export function LinkUnavailableState({ message }: { message: string }) {
  return (
    <State icon={<Clock className="w-16 h-16 text-gray-400 mb-4" />} title="Link indisponível">
      <p className="text-gray-600">{message}</p>
    </State>
  );
}

/**
 * A API não respondeu. A mensagem é fixa: em produção o Next troca a do erro de
 * servidor por um texto genérico em inglês, e o comprador precisa saber que
 * pode tentar de novo, não que o checkout sumiu.
 */
export function UnavailableState({ onRetry }: { onRetry: () => void }) {
  return (
    <State
      icon={<AlertCircle className="w-16 h-16 text-red-500 mb-4" />}
      title="Não foi possível carregar"
    >
      <p className="text-gray-600 mb-6">
        O servidor de pagamentos não respondeu agora. Tente de novo em instantes.
      </p>
      <Button onClick={onRetry}>Tentar novamente</Button>
    </State>
  );
}
