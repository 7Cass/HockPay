import { describe, expect, it } from 'vitest';
import { EditableCustomerFields, editableFieldsOf } from './customer.entity';

describe('editableFieldsOf', () => {
  it('copies the ten editable fields, null included', () => {
    expect(
      editableFieldsOf({
        name: 'Ana',
        email: null,
        phone: '11999990000',
        street: 'Rua A',
        number: '10',
        complement: null,
        city: 'Sao Paulo',
        state: 'SP',
        zipCode: '01000-000',
        country: 'BR',
      }),
    ).toEqual({
      name: 'Ana',
      email: null,
      phone: '11999990000',
      street: 'Rua A',
      number: '10',
      complement: null,
      city: 'Sao Paulo',
      state: 'SP',
      zipCode: '01000-000',
      country: 'BR',
    });
  });

  it('drops document, externalId and anything else a caller sends', () => {
    // A JS caller has no type to stop it.
    const body = {
      storeId: 'store-1',
      customerId: 'cus-1',
      externalId: 'cust_999',
      document: '11222333000181',
      metadata: { a: 1 },
      name: 'Ana',
    } as EditableCustomerFields;

    const fields = editableFieldsOf(body);

    expect(fields).toMatchObject({ name: 'Ana' });
    for (const key of ['storeId', 'customerId', 'externalId', 'document', 'metadata']) {
      expect(fields).not.toHaveProperty(key);
    }
  });

  it('leaves a field that was not sent as undefined, which the entity reads as unchanged', () => {
    expect(editableFieldsOf({ city: 'Campinas' }).phone).toBeUndefined();
  });
});
