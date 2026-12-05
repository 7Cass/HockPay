import { AlertConfig } from '../../domain/entities/alert-config.entity';
import { IAlertConfigRepository } from '../../domain/repositories/alert-config.repository.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { IEncryptionPort } from '../ports/encryption.port';
import { findScopedAlertConfig } from '../services/alert-config-scope';
import { buildDiscordAlertConfig, validateAlertEvents } from './alert-config.helpers';

export interface IUpdateAlertConfigInput {
  storeId: string;
  environment: Environment;
  configId: string;
  name?: string;
  discord?: {
    webhookUrl?: string;
  };
  events?: string[];
  isActive?: boolean;
}

export interface IUpdateAlertConfigOutput {
  alertConfig: AlertConfig;
}

export class UpdateAlertConfigUseCase {
  constructor(
    private readonly alertConfigRepository: IAlertConfigRepository,
    private readonly encryption: IEncryptionPort,
  ) {}

  async execute(input: IUpdateAlertConfigInput): Promise<IUpdateAlertConfigOutput> {
    const alertConfig = await findScopedAlertConfig(this.alertConfigRepository, input);

    if (input.events !== undefined) {
      validateAlertEvents(input.events);
    }

    const nextConfig = input.discord?.webhookUrl
      ? buildDiscordAlertConfig(input.discord.webhookUrl, this.encryption)
      : undefined;

    alertConfig.update({
      name: input.name?.trim(),
      events: input.events,
      isActive: input.isActive,
      encryptedConfig: nextConfig?.encryptedConfig,
      configPreview: nextConfig?.configPreview,
    });

    await this.alertConfigRepository.update(alertConfig);

    return { alertConfig };
  }
}
