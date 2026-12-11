import { customerChanges, customerDraft, customerErrors } from './customer-form';

const saved = {
  name: 'Ana Souza',
  email: 'ana@exemplo.com',
  phone: '11999990000',
  city: 'São Paulo',
  zipCode: '01000-000',
  country: 'BR',
};

const draft = customerDraft(saved);

describe('o rascunho que abre o formulário', () => {
  it('traz o que está gravado, e vazio no lugar do ausente', () => {
    expect(draft).toEqual({
      name: 'Ana Souza',
      email: 'ana@exemplo.com',
      phone: '11999990000',
      street: '',
      number: '',
      complement: '',
      city: 'São Paulo',
      state: '',
      zipCode: '01000-000',
      country: 'BR',
    });
  });

  it('não leva documento nem externalId, que não se editam', () => {
    const detail = { ...saved, document: '12345678909', externalId: 'cust_1' };
    const fromDetail = customerDraft(detail);
    expect(Object.keys(fromDetail)).not.toContain('document');
    expect(Object.keys(fromDetail)).not.toContain('externalId');
  });
});

describe('o e-mail, com a regra da API', () => {
  // A API valida com o `@IsEmail()` do class-validator, que é o `isEmail` do
  // validator com as opções padrão. Os casos abaixo são as respostas dele.
  const accepted = [
    'ana@exemplo.com',
    'ana+loja@exemplo.com.br',
    'ana@exemplo.co',
    'josé@exemplo.com',
    '"ana maria"@exemplo.com',
    'ana@exemplo.xn--p1ai',
    'ana@xn--exmplo-gva.com.br',
  ];

  const refused = [
    'a..b@exemplo.com',
    '.ana@exemplo.com',
    'ana.@exemplo.com',
    'ana@exemplo',
    'ana@exemplo.c',
    'ana@exemplo.com.',
    'ana@exemplo.123',
    'ana@ex_emplo.com',
    'ana@-exemplo.com',
    'ana@[127.0.0.1]',
    'ana maria@exemplo.com',
  ];

  it.each(accepted)('aceita %s', (email) => {
    expect(customerErrors({ ...draft, email }).email).toBeUndefined();
  });

  it.each(refused)('recusa %s', (email) => {
    expect(customerErrors({ ...draft, email }).email).toContain('e-mail');
  });

  it('valida o que vai para a API, sem o espaço em volta', () => {
    expect(customerErrors({ ...draft, email: '  ana@exemplo.com ' })).toEqual({});
  });

  it('vazio não é erro: apagar é limpar', () => {
    expect(customerErrors({ ...draft, email: '   ' })).toEqual({});
  });
});

describe('o CEP', () => {
  it('aceita com e sem hífen', () => {
    expect(customerErrors({ ...draft, zipCode: '01000-000' })).toEqual({});
    expect(customerErrors({ ...draft, zipCode: '01000000' })).toEqual({});
  });

  it('recusa o que não tem oito dígitos', () => {
    expect(customerErrors({ ...draft, zipCode: '0100-000' }).zipCode).toContain('CEP');
    expect(customerErrors({ ...draft, zipCode: '01000-0000' }).zipCode).toContain('CEP');
    expect(customerErrors({ ...draft, zipCode: '01.000-000' }).zipCode).toContain('CEP');
  });

  it('vazio não é erro', () => {
    expect(customerErrors({ ...draft, zipCode: '' })).toEqual({});
  });
});

describe('o que vai no PATCH', () => {
  it('nada, quando nada mudou', () => {
    expect(customerChanges(saved, draft)).toEqual({});
  });

  it('só o campo que mudou, sem o espaço em volta', () => {
    expect(customerChanges(saved, { ...draft, city: '  Campinas ', street: 'Rua A' })).toEqual({
      city: 'Campinas',
      street: 'Rua A',
    });
  });

  it('null no campo que foi apagado', () => {
    expect(customerChanges(saved, { ...draft, phone: '', email: '  ' })).toEqual({
      phone: null,
      email: null,
    });
  });

  it('não manda null para o que já estava vazio', () => {
    expect(customerChanges(saved, { ...draft, complement: '   ' })).toEqual({});
  });

  it('espaço a mais no que estava gravado não é mudança', () => {
    expect(customerChanges(saved, { ...draft, name: ' Ana Souza ' })).toEqual({});
  });
});
