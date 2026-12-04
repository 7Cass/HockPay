import { describe, expect, it, vi } from 'vitest';
import { MerchantRepository } from './merchant.repository';

describe('MerchantRepository', () => {
  it('normalizes the e-mail the same way the Email value object stores it', async () => {
    const prisma = {
      merchant: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    };
    const repository = new MerchantRepository(prisma as any);

    await repository.findByEmail('  Joao@Loja.com.BR ');

    expect(prisma.merchant.findUnique).toHaveBeenCalledWith({
      where: { email: 'joao@loja.com.br' },
    });
  });
});
