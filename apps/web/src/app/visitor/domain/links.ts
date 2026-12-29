/** O que mora fora da landing: o código e a documentação, no GitHub. */
const REPO = 'https://github.com/7Cass/HockPay';
const RUNBOOK = `${REPO}/blob/main/docs/RUNBOOK.md`;

export const LINKS = {
  repo: REPO,
  events: `${REPO}/blob/main/docs/EVENTS.md`,
  runbook: RUNBOOK,
  card: `${RUNBOOK}#cobrar-com-cartao-de-credito`,
  dispute: `${RUNBOOK}#simular-uma-disputa`,
  desk: `${RUNBOOK}#mesa-do-operador`,
} as const;
