import { cn } from '@/lib/utils';
import type { PaymentLinkStatus, PaymentStatus, SessionStatus } from '@/types/checkout';

interface BadgeProps {
  status: PaymentStatus | SessionStatus | PaymentLinkStatus;
  className?: string;
}

const statusConfig: Record<
  PaymentStatus | SessionStatus | PaymentLinkStatus,
  { label: string; className: string }
> = {
  PENDING: {
    label: 'Aguardando',
    className: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  },
  CONFIRMED: {
    label: 'Confirmado',
    className: 'bg-green-100 text-green-800 border-green-200',
  },
  RELEASED: {
    label: 'Liberado',
    className: 'bg-blue-100 text-blue-800 border-blue-200',
  },
  EXPIRED: {
    label: 'Expirado',
    className: 'bg-gray-100 text-gray-800 border-gray-200',
  },
  FAILED: {
    label: 'Falhou',
    className: 'bg-red-100 text-red-800 border-red-200',
  },
  REFUNDED: {
    label: 'Estornado',
    className: 'bg-gray-100 text-gray-800 border-gray-200',
  },
  OPEN: {
    label: 'Dados Pendentes',
    className: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  },
  COMPLETED: {
    label: 'Processando',
    className: 'bg-blue-100 text-blue-800 border-blue-200',
  },
  ACTIVE: {
    label: 'Ativo',
    className: 'bg-blue-100 text-blue-800 border-blue-200',
  },
  OPENED: {
    label: 'Aberto',
    className: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  },
  PAID: {
    label: 'Pago',
    className: 'bg-green-100 text-green-800 border-green-200',
  },
  CANCELLED: {
    label: 'Cancelado',
    className: 'bg-red-100 text-red-800 border-red-200',
  },
};

export function StatusBadge({ status, className }: BadgeProps) {
  // Um status que a API passe a mandar antes de o checkout conhecê-lo vira um
  // rótulo neutro, e não uma exceção que derruba a página inteira.
  const config = statusConfig[status] ?? {
    label: status,
    className: 'bg-gray-100 text-gray-800 border-gray-200',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center px-3 py-1 rounded-full text-sm font-medium border',
        config.className,
        className,
      )}
    >
      {config.label}
    </span>
  );
}
