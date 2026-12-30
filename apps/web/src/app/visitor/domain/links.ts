/** O que mora fora da landing: o código e a documentação, no GitHub, e o projeto no ar. */
const REPO = 'https://github.com/7Cass/HockPay';
const RUNBOOK = `${REPO}/blob/main/docs/RUNBOOK.md`;

export const LINKS = {
  repo: REPO,
  events: `${REPO}/blob/main/docs/EVENTS.md`,
  runbook: RUNBOOK,
  problem: `${REPO}/issues/new`,
  signature: `${REPO}/blob/main/docs/EVENTS.md#conferir-a-assinatura`,
  card: `${RUNBOOK}#cobrar-com-cart%C3%A3o-de-cr%C3%A9dito`,
  dispute: `${RUNBOOK}#simular-uma-disputa`,
  desk: `${RUNBOOK}#mesa-do-operador`,
  /** O cadastro de quem acabou de subir o projeto, com o endereço que ele tem lá. */
  localSignUp: 'http://localhost:4200/register',
} as const;
