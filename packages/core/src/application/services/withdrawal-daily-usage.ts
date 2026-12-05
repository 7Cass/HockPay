import { IWithdrawalRepository } from '../../domain/repositories/withdrawal.repository.interface';
import { WithdrawalDailyUsage } from './withdrawal-policy.service';

/**
 * O que uma conta ja pediu de saque hoje.
 *
 * Um lugar so para o "hoje" do limite diario: o saque que recusa
 * (`CreateWithdrawalUseCase`) e a leitura que avisa antes
 * (`GetWithdrawalPolicyUseCase`) contam a mesma janela, com o mesmo filtro. Se
 * cada um tivesse a sua, a tela diria "cabe" e a API recusaria.
 *
 * O dia e o do relogio do servidor, e conta todo saque criado nele,
 * qualquer que seja o estado -- um saque que falhou ainda gastou a vez.
 */
export async function readWithdrawalDailyUsage(
  withdrawals: Pick<IWithdrawalRepository, 'sumAmountCreatedInRange' | 'countCreatedInRange'>,
  accountId: string,
  now: Date = new Date(),
): Promise<WithdrawalDailyUsage> {
  const { startOfDay, endOfDay } = dayRange(now);
  // Em sequencia, e nao em `Promise.all`: dentro do saque isto roda na
  // transacao interativa, que tem uma conexao so.
  const requestedAmountInCents = await withdrawals.sumAmountCreatedInRange(
    accountId,
    startOfDay,
    endOfDay,
  );
  const requestedCount = await withdrawals.countCreatedInRange(accountId, startOfDay, endOfDay);

  return { requestedAmountInCents, requestedCount };
}

function dayRange(now: Date): { startOfDay: Date; endOfDay: Date } {
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);
  return { startOfDay, endOfDay };
}
