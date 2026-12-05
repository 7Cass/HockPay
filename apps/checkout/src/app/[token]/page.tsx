import { notFound } from 'next/navigation';
import { fetchCheckoutSession } from '@/lib/api-client';
import { CheckoutPage } from '@/components/checkout/CheckoutPage';

interface PageProps {
  params: Promise<{
    token: string;
  }>;
}

export default async function Page({ params }: PageProps) {
  const { token } = await params;
  // `null` só para 404 ou caminho que não pode ser token (favicon.ico, sondas
  // de bot), que nem chega à API. API fora lança e cai no error.tsx.
  const session = await fetchCheckoutSession(token);

  if (!session) {
    notFound();
  }

  return <CheckoutPage initialSession={session} token={token} />;
}
