import { AlertConfig } from '../../domain/entities/alert-config.entity';
import { IAlertConfigRepository } from '../../domain/repositories/alert-config.repository.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { findScopedAlertConfig } from '../services/alert-config-scope';

export interface IGetAlertConfigInput {
  storeId: string;
  environment: Environment;
  configId: string;
}

export interface IGetAlertConfigOutput {
  alertConfig: AlertConfig;
}

export class GetAlertConfigUseCase {
  constructor(private readonly alertConfigRepository: IAlertConfigRepository) {}

  async execute(input: IGetAlertConfigInput): Promise<IGetAlertConfigOutput> {
    const alertConfig = await findScopedAlertConfig(this.alertConfigRepository, input);

    return { alertConfig };
  }
}
