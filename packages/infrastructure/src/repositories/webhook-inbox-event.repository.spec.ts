import { describe, expect, it, vi } from 'vitest';
import { WebhookInboxEventRepository } from './webhook-inbox-event.repository';

describe('WebhookInboxEventRepository', () => {
  function makeRepository(staleIds: string[]) {
    const prisma = {
      webhookInboxEvent: {
        findMany: vi.fn().mockResolvedValue(staleIds.map((id) => ({ id }))),
        deleteMany: vi.fn().mockResolvedValue({ count: staleIds.length }),
      },
    };

    return { prisma, repository: new WebhookInboxEventRepository(prisma as any) };
  }

  it('deletes only the invalid events of the config beyond the newest ones', async () => {
    const { prisma, repository } = makeRepository(['old-1', 'old-2']);

    await repository.deleteInvalidBeyond('config-1', 100);

    expect(prisma.webhookInboxEvent.findMany).toHaveBeenCalledWith({
      where: { configId: 'config-1', signatureValid: false },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      skip: 100,
      select: { id: true },
    });
    expect(prisma.webhookInboxEvent.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['old-1', 'old-2'] } },
    });
  });

  it('deletes nothing while the config is under the cap', async () => {
    const { prisma, repository } = makeRepository([]);

    await repository.deleteInvalidBeyond('config-1', 100);

    expect(prisma.webhookInboxEvent.deleteMany).not.toHaveBeenCalled();
  });
});
