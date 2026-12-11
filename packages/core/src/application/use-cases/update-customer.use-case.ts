import {
  Customer,
  CustomerObject,
  EditableCustomerFields,
} from '../../domain/entities/customer.entity';
import { ICustomerRepository } from '../../domain/repositories/customer.repository.interface';
import { CustomerNotFoundError } from '../../domain/errors/customer-not-found.error';

/**
 * Quem esta sendo editado: pelo id interno, que todo cliente tem, ou pelo
 * `externalId`, que so o cliente criado pela integracao tem. Sempre dentro da
 * loja.
 */
export type UpdateCustomerLookup =
  { customerId: string; externalId?: never } | { externalId: string; customerId?: never };

export type UpdateCustomerChanges = EditableCustomerFields;

/**
 * Input DTO for UpdateCustomerUseCase.
 */
export type IUpdateCustomerInput = { storeId: string } & UpdateCustomerLookup &
  UpdateCustomerChanges;

/**
 * Output DTO for UpdateCustomerUseCase.
 */
export interface IUpdateCustomerOutput {
  customer: CustomerObject;
}

/**
 * Use Case: Update Customer
 *
 * Edita o cadastro de um cliente da loja, achado pelo id interno (o dashboard)
 * ou pelo `externalId` (a integracao). As duas rotas da API usam este caso de
 * uso, entao o `null` vale nas duas.
 *
 * Business rules:
 * - Cliente de outra loja responde como inexistente
 * - Campo ausente nao muda; `null` limpa
 * - Documento e `externalId` nao mudam
 * - Muda so o cadastro: pagamentos e recibos guardam a propria copia do pagador
 */
export class UpdateCustomerUseCase {
  constructor(private readonly customerRepository: ICustomerRepository) {}

  async execute(input: IUpdateCustomerInput): Promise<IUpdateCustomerOutput> {
    const customer = await this.find(input);

    customer.update({
      name: input.name,
      email: input.email,
      phone: input.phone,
      street: input.street,
      number: input.number,
      complement: input.complement,
      city: input.city,
      state: input.state,
      zipCode: input.zipCode,
      country: input.country,
    });

    await this.customerRepository.update(customer);

    return {
      customer: customer.toObject(),
    };
  }

  private async find(input: IUpdateCustomerInput): Promise<Customer> {
    if (input.customerId !== undefined) {
      const customer = await this.customerRepository.findById(input.customerId);
      if (!customer || customer.storeId !== input.storeId) {
        throw new CustomerNotFoundError(input.customerId);
      }
      return customer;
    }

    const customer = await this.customerRepository.findByExternalId(
      input.storeId,
      input.externalId,
    );
    if (!customer) {
      throw new CustomerNotFoundError(input.externalId);
    }
    return customer;
  }
}
