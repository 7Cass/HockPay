'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle, Clock, Loader2, Play, XCircle } from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AmountDisplay } from './AmountDisplay';
import { LineItemsSummary } from './LineItemsSummary';
import { CopyPasteButton } from './CopyPasteButton';
import { QRCodeDisplay } from './QRCodeDisplay';
import { Timer } from './Timer';
import { fetchPaymentLinkSession, simulatePaymentLink } from '@/lib/api-client';
import { env } from '@/lib/env';
import type { PaymentLinkPublicSession } from '@/types/checkout';

interface PaymentLinkPageProps {
  initialSession: PaymentLinkPublicSession;
  token: string;
}

export function PaymentLinkPage({ initialSession, token }: PaymentLinkPageProps) {
  const [session, setSession] = useState(initialSession);
  const [loadingAction, setLoadingAction] = useState<'pay' | 'fail' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [document, setDocument] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  /** O servidor recusou o link (422): cancelado ou expirado do lado de lá. */
  const [refusedMessage, setRefusedMessage] = useState<string | null>(null);
  const payment = session.lastPayment;
  const isPaid =
    session.paymentLink.status === 'PAID' ||
    payment?.status === 'CONFIRMED' ||
    payment?.status === 'RELEASED';
  const isUnavailable =
    refusedMessage !== null ||
    session.paymentLink.status === 'EXPIRED' ||
    session.paymentLink.status === 'CANCELLED' ||
    session.pixCharge.status === 'EXPIRED' ||
    session.pixCharge.status === 'CANCELLED';

  // Pergunta ao servidor e adota a resposta. Um 422 quer dizer que o link foi
  // cancelado ou expirou lá; antes ele virava `null` e a tela seguia pagável.
  const refresh = useCallback(async () => {
    try {
      const result = await fetchPaymentLinkSession(token);
      if (result.kind === 'ok') setSession(result.session);
      if (result.kind === 'unavailable') setRefusedMessage(result.message);
    } catch {
      // API fora por um instante: o próximo intervalo tenta de novo.
    }
  }, [token]);

  useEffect(() => {
    if (isPaid || isUnavailable) return;

    const interval = setInterval(refresh, 5000);

    return () => clearInterval(interval);
  }, [isPaid, isUnavailable, refresh]);

  const handleSimulate = async (action: 'pay' | 'fail') => {
    if (action === 'pay' && !session.actions.canPay) return;
    if (action === 'fail' && !session.actions.canFail) return;
    if (action === 'pay' && !document.trim()) {
      setActionError('Informe o CPF ou CNPJ do pagador.');
      return;
    }

    setActionError(null);
    setLoadingAction(action);
    try {
      const result = await simulatePaymentLink(
        token,
        action,
        action === 'pay'
          ? {
              document: document.trim(),
              name: name.trim() || undefined,
              email: email.trim() || undefined,
            }
          : undefined,
      );
      if (!result.success) {
        setActionError(result.error || 'Erro ao simular pagamento.');
        return;
      }

      const updated = await fetchPaymentLinkSession(token).catch(() => null);
      if (updated?.kind === 'ok') {
        setSession({
          ...updated.session,
          lastPayment: result.payment ?? updated.session.lastPayment,
        });
      }
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <h1 className="text-xl font-semibold text-gray-900">Link de pagamento</h1>
        <StatusBadge status={session.paymentLink.status} />
      </CardHeader>
      <CardContent>
        <div className="mb-6">
          <AmountDisplay
            amountInCents={session.paymentLink.amount}
            currency={session.paymentLink.currency}
          />
        </div>

        {(session.paymentLink.description || session.paymentLink.title) && (
          <p className="text-center text-gray-600 mb-4">
            {session.paymentLink.description || session.paymentLink.title}
          </p>
        )}

        <LineItemsSummary
          items={session.paymentLink.items}
          currency={session.paymentLink.currency}
        />

        {isPaid && (
          <div className="flex flex-col items-center py-8 text-center">
            <CheckCircle className="w-16 h-16 text-green-500 mb-4" />
            <h2 className="text-2xl font-bold text-gray-900 mb-2">Pagamento confirmado</h2>
            <p className="text-gray-600">Obrigado. O pagamento já foi registrado.</p>
          </div>
        )}

        {!isPaid && isUnavailable && (
          <div className="flex flex-col items-center py-8 text-center">
            <Clock className="w-16 h-16 text-gray-400 mb-4" />
            <h2 className="text-2xl font-bold text-gray-900 mb-2">Link indisponível</h2>
            <p className="text-gray-600">
              {refusedMessage ?? 'Este link expirou ou foi cancelado.'}
            </p>
          </div>
        )}

        {!isPaid && !isUnavailable && (
          <>
            <div className="flex justify-center mb-4">
              {/* O relógio local zerado não fecha o link: quem decide é o servidor. */}
              <Timer expiresAt={session.pixCharge.expiresAt} onExpire={refresh} />
            </div>
            <div className="flex justify-center mb-6">
              <QRCodeDisplay qrCodeBase64={session.pixCharge.pixQrCode} />
            </div>
            <div className="max-w-md mx-auto space-y-3">
              <CopyPasteButton pixCopyPaste={session.pixCharge.pixCopyPaste} />
              <input
                className="w-full h-10 px-3 border border-gray-300 rounded-md text-sm"
                placeholder="CPF / CNPJ"
                value={document}
                onChange={(event) => setDocument(event.target.value)}
              />
              <input
                className="w-full h-10 px-3 border border-gray-300 rounded-md text-sm"
                placeholder="Nome (opcional)"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <input
                className="w-full h-10 px-3 border border-gray-300 rounded-md text-sm"
                placeholder="E-mail (opcional)"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>

            {payment?.status === 'FAILED' && (
              <div className="mt-4 flex items-center justify-center gap-2 text-sm text-red-600">
                <XCircle className="h-4 w-4" />A última tentativa falhou. Você pode tentar novamente
                com o mesmo Pix.
              </div>
            )}

            {env.devMode && (session.actions.canPay || session.actions.canFail) && (
              <div className="mt-4 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
                <p className="text-sm text-yellow-800 font-medium mb-3">
                  Modo Desenvolvimento - Simular Link
                </p>
                {actionError && (
                  <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                    {actionError}
                  </p>
                )}
                <div className="flex gap-2 flex-wrap">
                  {session.actions.canPay && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => handleSimulate('pay')}
                      disabled={loadingAction !== null}
                    >
                      {loadingAction === 'pay' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <>
                          <Play className="w-4 h-4 mr-1" />
                          Pagar
                        </>
                      )}
                    </Button>
                  )}
                  {session.actions.canFail && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleSimulate('fail')}
                      disabled={loadingAction !== null}
                    >
                      {loadingAction === 'fail' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        'Falhar'
                      )}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
