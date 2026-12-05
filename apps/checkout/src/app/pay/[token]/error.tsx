'use client';

import { UnavailableState } from '@/components/checkout/PageStates';

interface ErrorProps {
  error: Error;
  reset: () => void;
}

export default function Error({ reset }: ErrorProps) {
  return <UnavailableState onRetry={reset} />;
}
