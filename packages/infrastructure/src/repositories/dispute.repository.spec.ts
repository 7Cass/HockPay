import { describe, expect, it, vi } from 'vitest';
import { Dispute, Environment, PaymentAlreadyDisputedError } from '@hockpay/core';
import { Prisma } from '@hockpay/database';
import { DisputeRepository } from './dispute.repository';

const OPENED_AT = new Date('2026-12-01T12:00:00.000Z');
const RESPOND_BY = new Date('2026-12-08T12:00:00.000Z');

function opened(): Dispute {
  return Dispute.open({
    storeId: 'store-1',
    environment: Environment.TEST,
    paymentId: 'pay-1',
    amount: 7_500,
    openedAt: OPENED_AT,
  });
}

function disputeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'dsp-1',
    storeId: 'store-1',
    environment: 'TEST',
    paymentId: 'pay-1',
    status: 'OPEN',
    reason: 'fraudulent',
    amount: 7_500,
    fee: 1_500,
    currency: 'BRL',
    respondBy: RESPOND_BY,
    evidenceText: null,
    evidenceTrackingCode: null,
    evidenceDeliveredAt: null,
    evidenceOrderUrl: null,
    evidenceSubmittedAt: null,
    decidedBy: null,
    decidedByOperatorId: null,
    decisionReason: null,
    decidedAt: null,
    closedAt: null,
    createdAt: OPENED_AT,
    updatedAt: OPENED_AT,
    ...overrides,
  };
}

function normalizeQuery(strings: TemplateStringsArray | string[]): string {
  return Array.from(strings).join('?').replace(/\s+/g, ' ').trim();
}

describe('DisputeRepository.create', () => {
  it('turns the one-Disputa-per-payment violation into PaymentAlreadyDisputedError', async () => {
    const violation = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { modelName: 'Dispute', target: ['payment_id'] },
    });
    const prisma = { dispute: { create: vi.fn().mockRejectedValue(violation) } };
    const repository = new DisputeRepository(prisma as never);

    const refused = repository.create(opened());

    await expect(refused).rejects.toBeInstanceOf(PaymentAlreadyDisputedError);
    await expect(refused).rejects.toMatchObject({ code: 'PAYMENT_ALREADY_DISPUTED' });
  });

  it('lets any other database error through untouched', async () => {
    const error = new Prisma.PrismaClientKnownRequestError('Foreign key failed', {
      code: 'P2003',
      clientVersion: 'test',
    });
    const prisma = { dispute: { create: vi.fn().mockRejectedValue(error) } };
    const repository = new DisputeRepository(prisma as never);

    await expect(repository.create(opened())).rejects.toBe(error);
  });

  it('writes the opening with its own id, the deadline and no evidence or decision', async () => {
    const dispute = opened();
    const prisma = { dispute: { create: vi.fn().mockResolvedValue(undefined) } };
    const repository = new DisputeRepository(prisma as never);

    await repository.create(dispute);

    expect(prisma.dispute.create.mock.calls[0][0].data).toMatchObject({
      id: dispute.id,
      storeId: 'store-1',
      environment: 'TEST',
      paymentId: 'pay-1',
      status: 'OPEN',
      reason: 'fraudulent',
      amount: 7_500,
      fee: 1_500,
      respondBy: RESPOND_BY,
      evidenceText: null,
      evidenceSubmittedAt: null,
      decidedBy: null,
      decidedAt: null,
      closedAt: null,
      createdAt: OPENED_AT,
    });
  });
});

describe('DisputeRepository.update', () => {
  it('flattens the Evidencia and the decision into their columns', async () => {
    const dispute = opened();
    const submittedAt = new Date('2026-12-02T12:00:00.000Z');
    const decidedAt = new Date('2026-12-03T12:00:00.000Z');
    dispute.submitEvidence(
      {
        text: 'Entregue.',
        trackingCode: 'BR123',
        deliveredAt: new Date('2026-11-30T00:00:00.000Z'),
        orderUrl: 'https://loja.example.com/pedidos/1',
      },
      submittedAt,
    );
    dispute.close('WON', { by: 'OPERATOR', operatorId: 'op-1', reason: 'Rastreio ok', decidedAt });
    const prisma = { dispute: { update: vi.fn().mockResolvedValue(undefined) } };
    const repository = new DisputeRepository(prisma as never);

    await repository.update(dispute);

    expect(prisma.dispute.update).toHaveBeenCalledWith({
      where: { id: dispute.id },
      data: expect.objectContaining({
        status: 'WON',
        evidenceText: 'Entregue.',
        evidenceTrackingCode: 'BR123',
        evidenceDeliveredAt: new Date('2026-11-30T00:00:00.000Z'),
        evidenceOrderUrl: 'https://loja.example.com/pedidos/1',
        evidenceSubmittedAt: submittedAt,
        decidedBy: 'OPERATOR',
        decidedByOperatorId: 'op-1',
        decisionReason: 'Rastreio ok',
        decidedAt,
        closedAt: decidedAt,
      }),
    });
  });
});

describe('DisputeRepository reads', () => {
  it('locks the row with FOR UPDATE and reads it back with the nested Evidencia and decision', async () => {
    const submittedAt = new Date('2026-12-02T12:00:00.000Z');
    const decidedAt = new Date('2026-12-08T12:01:00.000Z');
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'dsp-1' }]),
      dispute: {
        findUnique: vi.fn().mockResolvedValue(
          disputeRow({
            status: 'LOST',
            evidenceText: 'Entregue.',
            evidenceSubmittedAt: submittedAt,
            decidedBy: 'SYSTEM',
            decisionReason: 'Prazo de resposta vencido sem Evidencia',
            decidedAt,
            closedAt: decidedAt,
          }),
        ),
      },
    };
    const repository = new DisputeRepository(prisma as never);

    const dispute = await repository.findByIdForUpdate('dsp-1');

    const query = normalizeQuery(prisma.$queryRaw.mock.calls[0][0]);
    expect(query).toContain('FROM disputes');
    expect(query).toContain('FOR UPDATE');
    expect(prisma.$queryRaw.mock.calls[0][1]).toBe('dsp-1');
    expect(prisma.dispute.findUnique).toHaveBeenCalledWith({ where: { id: 'dsp-1' } });
    expect(dispute?.toObject()).toMatchObject({
      id: 'dsp-1',
      environment: Environment.TEST,
      status: 'LOST',
      openedAt: OPENED_AT,
      respondBy: RESPOND_BY,
      evidence: {
        text: 'Entregue.',
        trackingCode: null,
        deliveredAt: null,
        orderUrl: null,
        submittedAt,
      },
      decision: {
        by: 'SYSTEM',
        operatorId: null,
        reason: 'Prazo de resposta vencido sem Evidencia',
        decidedAt,
      },
    });
  });

  it('a lock that finds nothing returns null without a second read', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      dispute: { findUnique: vi.fn() },
    };
    const repository = new DisputeRepository(prisma as never);

    await expect(repository.findByIdForUpdate('missing')).resolves.toBeNull();
    expect(prisma.dispute.findUnique).not.toHaveBeenCalled();
  });

  it('an unanswered, undecided row reads back with null evidence and decision', async () => {
    const prisma = { dispute: { findUnique: vi.fn().mockResolvedValue(disputeRow()) } };
    const repository = new DisputeRepository(prisma as never);

    const dispute = await repository.findByPaymentId('pay-1');

    expect(prisma.dispute.findUnique).toHaveBeenCalledWith({ where: { paymentId: 'pay-1' } });
    expect(dispute?.evidence).toBeNull();
    expect(dispute?.decision).toBeNull();
  });

  it("lists the store's Disputas of one environment, newest first with the id as tie-breaker", async () => {
    const prisma = {
      dispute: {
        findMany: vi.fn().mockResolvedValue([disputeRow()]),
        count: vi.fn().mockResolvedValue(1),
      },
    };
    const repository = new DisputeRepository(prisma as never);
    const filter = { storeId: 'store-1', environment: Environment.TEST, status: 'OPEN' as const };

    await repository.list({ ...filter, limit: 20, offset: 40 });
    await repository.count({ storeId: 'store-1', environment: Environment.LIVE });

    expect(prisma.dispute.findMany).toHaveBeenCalledWith({
      where: { storeId: 'store-1', environment: 'TEST', status: 'OPEN' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
      skip: 40,
    });
    expect(prisma.dispute.count).toHaveBeenCalledWith({
      where: { storeId: 'store-1', environment: 'LIVE' },
    });
  });
});

describe('DisputeRepository.summarizeHeld', () => {
  it('sums only OPEN and UNDER_REVIEW of the store and environment', async () => {
    const prisma = {
      dispute: {
        aggregate: vi.fn().mockResolvedValue({ _count: { _all: 2 }, _sum: { amount: 12_500 } }),
      },
    };
    const repository = new DisputeRepository(prisma as never);

    const summary = await repository.summarizeHeld({
      storeId: 'store-1',
      environment: Environment.LIVE,
    });

    expect(summary).toEqual({ heldCount: 2, heldAmount: 12_500 });
    expect(prisma.dispute.aggregate).toHaveBeenCalledWith({
      where: {
        storeId: 'store-1',
        environment: 'LIVE',
        status: { in: ['OPEN', 'UNDER_REVIEW'] },
      },
      _count: { _all: true },
      _sum: { amount: true },
    });
  });

  it('with nothing held, the amount is 0 and not null', async () => {
    const prisma = {
      dispute: {
        aggregate: vi.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: { amount: null } }),
      },
    };
    const repository = new DisputeRepository(prisma as never);

    await expect(
      repository.summarizeHeld({ storeId: 'store-1', environment: Environment.TEST }),
    ).resolves.toEqual({ heldCount: 0, heldAmount: 0 });
  });
});

describe('DisputeRepository, the reads of the risk engine', () => {
  const range = {
    from: new Date('2026-11-06T15:00:00.000Z'),
    to: new Date('2026-12-06T15:00:00.000Z'),
  };
  // LIVE by the opening, in any status: a won Disputa was a contestation too.
  const where = {
    storeId: 'store-1',
    environment: 'LIVE',
    createdAt: { gte: range.from, lt: range.to },
  };

  it('lists the disputed payments by opening', async () => {
    const prisma = {
      dispute: {
        findMany: vi.fn().mockResolvedValue([{ paymentId: 'pay-1' }, { paymentId: 'pay-2' }]),
      },
    };
    const repository = new DisputeRepository(prisma as never);

    await expect(repository.liveDisputedPaymentIdsBetween('store-1', range)).resolves.toEqual([
      'pay-1',
      'pay-2',
    ]);
    expect(prisma.dispute.findMany).toHaveBeenCalledWith({
      where,
      select: { paymentId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  });

  it('counts them with the same filter', async () => {
    const prisma = { dispute: { count: vi.fn().mockResolvedValue(2) } };
    const repository = new DisputeRepository(prisma as never);

    await expect(repository.liveOpenedCountBetween('store-1', range)).resolves.toBe(2);
    expect(prisma.dispute.count).toHaveBeenCalledWith({ where });
  });
});

describe('DisputeRepository.findOverdueOpen', () => {
  it('asks for OPEN ones whose deadline is due, oldest deadline first, capped', async () => {
    const now = new Date('2026-12-08T12:00:00.000Z');
    const prisma = { dispute: { findMany: vi.fn().mockResolvedValue([{ id: 'dsp-1' }]) } };
    const repository = new DisputeRepository(prisma as never);

    await expect(repository.findOverdueOpen(now, 50)).resolves.toEqual([{ id: 'dsp-1' }]);
    expect(prisma.dispute.findMany).toHaveBeenCalledWith({
      where: { status: 'OPEN', respondBy: { lte: now } },
      select: { id: true },
      orderBy: [{ respondBy: 'asc' }, { id: 'asc' }],
      take: 50,
    });
  });
});

describe('DisputeRepository desk queries', () => {
  it('with no filter, reads every store, environment and status', async () => {
    const prisma = {
      dispute: {
        findMany: vi.fn().mockResolvedValue([disputeRow()]),
        count: vi.fn().mockResolvedValue(1),
      },
    };
    const repository = new DisputeRepository(prisma as never);

    const disputes = await repository.listAcrossStores({ limit: 25, offset: 0 });
    await repository.countAcrossStores({});

    expect(disputes.map((dispute) => dispute.id)).toEqual(['dsp-1']);
    expect(prisma.dispute.findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 25,
      skip: 0,
    });
    expect(prisma.dispute.count).toHaveBeenCalledWith({ where: {} });
  });

  it('narrows by store, environment and any of the statuses, and ignores an empty status list', async () => {
    const prisma = {
      dispute: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
    };
    const repository = new DisputeRepository(prisma as never);

    await repository.listAcrossStores({
      storeId: 'store-1',
      environment: Environment.LIVE,
      statuses: ['OPEN', 'UNDER_REVIEW'],
      limit: 25,
      offset: 25,
    });
    await repository.countAcrossStores({ storeId: 'store-1', statuses: [] });

    expect(prisma.dispute.findMany.mock.calls[0][0].where).toEqual({
      storeId: 'store-1',
      environment: 'LIVE',
      status: { in: ['OPEN', 'UNDER_REVIEW'] },
    });
    expect(prisma.dispute.count).toHaveBeenCalledWith({ where: { storeId: 'store-1' } });
  });
});
