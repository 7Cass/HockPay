import { InternalInvariantError, OPERATOR_AUDIT_ACTION } from '@hockpay/core';
import { describe, expect, it } from 'vitest';
import { toDomainOperatorAuditAction } from './prisma-mapping';

describe('toDomainOperatorAuditAction', () => {
  it('reads every action the desk records', () => {
    expect(toDomainOperatorAuditAction('operator.login')).toBe(OPERATOR_AUDIT_ACTION.LOGIN);
    expect(toDomainOperatorAuditAction('store.suspicion_dismissed')).toBe(
      OPERATOR_AUDIT_ACTION.STORE_SUSPICION_DISMISSED,
    );
  });

  it('refuses an action outside the closed vocabulary instead of passing it on', () => {
    expect(() => toDomainOperatorAuditAction('store.deleted')).toThrow(InternalInvariantError);
    expect(() => toDomainOperatorAuditAction('store.deleted')).toThrow(/store\.deleted/);
  });
});
