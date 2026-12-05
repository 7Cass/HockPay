import { AlertConfig } from '../../domain/entities/alert-config.entity';
import { IAlertConfigRepository } from '../../domain/repositories/alert-config.repository.interface';
import { Environment } from '../../domain/value-objects/environment.vo';

export interface IListAlertConfigsInput {
  storeId: string;
  /** O ambiente de quem chama: so os alertas dele. */
  environment: Environment;
}

export interface IListAlertConfigsOutput {
  alertConfigs: AlertConfig[];
}

export class ListAlertConfigsUseCase {
  constructor(private readonly alertConfigRepository: IAlertConfigRepository) {}

  async execute(input: IListAlertConfigsInput): Promise<IListAlertConfigsOutput> {
    return {
      alertConfigs: await this.alertConfigRepository.findByStoreId(
        input.storeId,
        input.environment,
      ),
    };
  }
}
