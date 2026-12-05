import { notFound } from 'next/navigation';
import { fetchPaymentLinkSession } from '@/lib/api-client';
import { PaymentLinkPage } from '@/components/checkout/PaymentLinkPage';
import { LinkUnavailableState } from '@/components/checkout/PageStates';

interface PageProps {
  params: Promise<{
    token: string;
  }>;
}

export default async function Page({ params }: PageProps) {
  const { token } = await params;
  // 404 vira "não encontrado"; 422 (cancelado ou expirado) tem tela própria;
  // API fora lança e cai no error.tsx, que oferece tentar de novo.
  const result = await fetchPaymentLinkSession(token);

  if (result.kind === 'not_found') {
    notFound();
  }

  if (result.kind === 'unavailable') {
    return <LinkUnavailableState message={result.message} />;
  }

  return <PaymentLinkPage initialSession={result.session} token={token} />;
}
