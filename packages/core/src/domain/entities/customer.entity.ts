import { Document } from '../value-objects/document.vo';

/**
 * Domain Entity: Customer
 *
 * Represents a customer in the system.
 * Customers are scoped to a store and identified by their document.
 */
export class Customer {
  private readonly _id: string;
  private readonly _storeId: string;
  private _externalId?: string;
  private _name?: string;
  private _email?: string;
  private readonly _document: Document;
  private _phone?: string;
  private _street?: string;
  private _number?: string;
  private _complement?: string;
  private _city?: string;
  private _state?: string;
  private _zipCode?: string;
  private _country?: string;
  private readonly _metadata?: Record<string, unknown>;
  private readonly _createdAt: Date;
  private _updatedAt: Date;

  private constructor(props: CustomerProps) {
    this._id = props.id;
    this._storeId = props.storeId;
    this._externalId = props.externalId;
    this._name = props.name;
    this._email = props.email;
    this._document = props.document;
    this._phone = props.phone;
    this._street = props.street;
    this._number = props.number;
    this._complement = props.complement;
    this._city = props.city;
    this._state = props.state;
    this._zipCode = props.zipCode;
    // O padrao 'BR' e de quem cria (`create`), e nao de quem le: um pais limpo
    // com `null` tem que voltar limpo do banco.
    this._country = props.country;
    this._metadata = props.metadata;
    this._createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
  }

  /**
   * Factory method to create a new Customer.
   * Use this when creating a brand new customer (not from persistence).
   */
  static create(props: CreateCustomerProps): Customer {
    return new Customer({
      id: crypto.randomUUID(),
      storeId: props.storeId,
      externalId: props.externalId,
      name: props.name,
      email: props.email,
      document: props.document,
      phone: props.phone,
      street: props.street,
      number: props.number,
      complement: props.complement,
      city: props.city,
      state: props.state,
      zipCode: props.zipCode,
      country: props.country ?? 'BR',
      metadata: props.metadata,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  /**
   * Factory method to reconstitute a Customer from persistence.
   * Use this when loading a customer from the database.
   */
  static reconstitute(props: CustomerProps): Customer {
    return new Customer(props);
  }

  // Getters

  get id(): string {
    return this._id;
  }

  get storeId(): string {
    return this._storeId;
  }

  get externalId(): string | undefined {
    return this._externalId;
  }

  get name(): string | undefined {
    return this._name;
  }

  get email(): string | undefined {
    return this._email;
  }

  get document(): Document {
    return this._document;
  }

  get phone(): string | undefined {
    return this._phone;
  }

  get street(): string | undefined {
    return this._street;
  }

  get number(): string | undefined {
    return this._number;
  }

  get complement(): string | undefined {
    return this._complement;
  }

  get city(): string | undefined {
    return this._city;
  }

  get state(): string | undefined {
    return this._state;
  }

  get zipCode(): string | undefined {
    return this._zipCode;
  }

  get country(): string | undefined {
    return this._country;
  }

  get metadata(): Record<string, unknown> | undefined {
    return this._metadata;
  }

  get createdAt(): Date {
    return this._createdAt;
  }

  get updatedAt(): Date {
    return this._updatedAt;
  }

  /**
   * Update customer fields.
   *
   * Campo ausente (`undefined`) nao muda; `null` limpa. O documento nao esta
   * aqui: e a identidade do cliente na loja.
   */
  update(props: UpdateCustomerProps): void {
    if (props.externalId !== undefined) this._externalId = props.externalId;
    if (props.name !== undefined) this._name = props.name ?? undefined;
    if (props.email !== undefined) this._email = props.email ?? undefined;
    if (props.phone !== undefined) this._phone = props.phone ?? undefined;
    if (props.street !== undefined) this._street = props.street ?? undefined;
    if (props.number !== undefined) this._number = props.number ?? undefined;
    if (props.complement !== undefined) this._complement = props.complement ?? undefined;
    if (props.city !== undefined) this._city = props.city ?? undefined;
    if (props.state !== undefined) this._state = props.state ?? undefined;
    if (props.zipCode !== undefined) this._zipCode = props.zipCode ?? undefined;
    if (props.country !== undefined) this._country = props.country ?? undefined;
    this._updatedAt = new Date();
  }

  /**
   * Convert to plain object (useful for serialization).
   */
  toObject(): CustomerObject {
    return {
      id: this._id,
      storeId: this._storeId,
      externalId: this._externalId,
      name: this._name,
      email: this._email,
      document: this._document.value,
      formattedDocument: this._document.formatted,
      documentType: this._document.type,
      phone: this._phone,
      street: this._street,
      number: this._number,
      complement: this._complement,
      city: this._city,
      state: this._state,
      zipCode: this._zipCode,
      country: this._country,
      metadata: this._metadata,
      createdAt: this._createdAt,
      updatedAt: this._updatedAt,
    };
  }
}

/**
 * Properties needed to create a new Customer.
 */
export interface CreateCustomerProps {
  storeId: string;
  externalId?: string;
  name?: string;
  email?: string;
  document: Document;
  phone?: string;
  street?: string;
  number?: string;
  complement?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  country?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Os campos do cadastro que a edicao muda: ausente nao muda, `null` limpa.
 * Documento e `externalId` ficam de fora.
 */
export interface EditableCustomerFields {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  street?: string | null;
  number?: string | null;
  complement?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  country?: string | null;
}

/**
 * Os campos editaveis de qualquer coisa que os carregue (o body da API, o
 * input do caso de uso), e nada alem deles.
 *
 * E aqui que documento e `externalId` ficam de fora da edicao: copiar campo a
 * campo, e nao espalhar o objeto, impede que um chamador em JS os passe. O
 * `Record` exige as dez chaves, entao um campo novo em `EditableCustomerFields`
 * nao compila sem entrar aqui.
 */
export function editableFieldsOf(source: EditableCustomerFields): EditableCustomerFields {
  const fields: Record<keyof EditableCustomerFields, string | null | undefined> = {
    name: source.name,
    email: source.email,
    phone: source.phone,
    street: source.street,
    number: source.number,
    complement: source.complement,
    city: source.city,
    state: source.state,
    zipCode: source.zipCode,
    country: source.country,
  };
  return fields;
}

/**
 * Properties for updating a Customer.
 *
 * `externalId` so preenche: e o enriquecimento do pagamento pela API que o
 * grava num cliente que ainda nao tinha. A edicao do lojista nao o toca.
 */
export interface UpdateCustomerProps extends EditableCustomerFields {
  externalId?: string;
}

/**
 * All properties of a Customer (for reconstitution from persistence).
 */
export interface CustomerProps {
  id: string;
  storeId: string;
  externalId?: string;
  name?: string;
  email?: string;
  document: Document;
  phone?: string;
  street?: string;
  number?: string;
  complement?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  country?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Simplified object representation of a Customer (for serialization).
 */
export interface CustomerObject {
  id: string;
  storeId: string;
  externalId?: string;
  name?: string;
  email?: string;
  document: string;
  formattedDocument: string;
  documentType: 'CPF' | 'CNPJ';
  phone?: string;
  street?: string;
  number?: string;
  complement?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  country?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}
