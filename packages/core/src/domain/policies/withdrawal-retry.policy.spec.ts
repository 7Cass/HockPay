import { describe, expect, it } from 'vitest';
import { decideWithdrawalRetry } from './withdrawal-retry.policy';

const now = new Date('2026-12-10T12:00:00.000Z');

describe('decideWithdrawalRetry', () => {
  it('retries the first failed attempt after 30 seconds', () => {
    expect(decideWithdrawalRetry({ processingAttempts: 1, now })).toEqual({
      action: 'retry',
      nextProcessAt: new Date('2026-12-10T12:00:30.000Z'),
    });
  });

  it('retries the second failed attempt after 2 minutes', () => {
    expect(decideWithdrawalRetry({ processingAttempts: 2, now })).toEqual({
      action: 'retry',
      nextProcessAt: new Date('2026-12-10T12:02:00.000Z'),
    });
  });

  it('fails the withdrawal on the third failed attempt', () => {
    expect(decideWithdrawalRetry({ processingAttempts: 3, now })).toEqual({ action: 'fail' });
  });

  it('fails past the third attempt too', () => {
    expect(decideWithdrawalRetry({ processingAttempts: 7, now })).toEqual({ action: 'fail' });
  });

  it('treats an attempt count below one as the first attempt', () => {
    expect(decideWithdrawalRetry({ processingAttempts: 0, now })).toEqual({
      action: 'retry',
      nextProcessAt: new Date('2026-12-10T12:00:30.000Z'),
    });
  });
});
