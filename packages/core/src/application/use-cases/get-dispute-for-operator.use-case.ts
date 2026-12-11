import { DisputeNotFoundError } from '../../domain/errors/dispute-not-found.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { DeskDisputeView } from '../services/dispute-view';
import { toDeskViews } from './dispute.helpers';

export interface IGetDisputeForOperatorInput {
  disputeId: string;
}

export interface IGetDisputeForOperatorOutput {
  dispute: DeskDisputeView;
}

/**
 * Use Case: the desk reads one Disputa, of any store, to decide it: the
 * payment, the raw Motivo, the Prazo de resposta and the Evidencia.
 *
 * No `environment`: the id already names one Disputa, and the Disputa carries
 * its own. A pure read, like the queue: it writes nothing on the trail.
 */
export class GetDisputeForOperatorUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IGetDisputeForOperatorInput): Promise<IGetDisputeForOperatorOutput> {
    return this.unitOfWork.execute(async (repos) => {
      const dispute = await repos.disputeRepository.findById(input.disputeId);
      if (!dispute) {
        throw new DisputeNotFoundError(input.disputeId);
      }
      const [view] = await toDeskViews(repos, [dispute]);
      return { dispute: view };
    });
  }
}
