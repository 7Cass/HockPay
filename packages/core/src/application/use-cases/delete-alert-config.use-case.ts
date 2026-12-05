import { IAlertConfigRepository } from '../../domain/repositories/alert-config.repository.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { findScopedAlertConfig } from '../services/alert-config-scope';

export interface IDeleteAlertConfigInput {
  storeId: string;
  environment: Environment;
  configId: string;
}

export class DeleteAlertConfigUseCase {
  constructor(private readonly alertConfigRepository: IAlertConfigRepository) {}

  async execute(input: IDeleteAlertConfigInput): Promise<void> {
    await findScopedAlertConfig(this.alertConfigRepository, input);

    await this.alertConfigRepository.delete(input.configId);
  }
}
