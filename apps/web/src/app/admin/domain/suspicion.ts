import type { Tone } from '../ui/tone';
import type { OperatorSuspicion, SuspicionReference } from '../services/operator-suspicion.service';

/**
 * O vocabulário da Suspeita, como a mesa lê.
 *
 * O veredito é o próprio estado: uma Suspeita confirmada procede, uma
 * descartada não. Confirmar não suspende nada; o tom só diz o que o operador
 * concluiu.
 */
export const SUSPICION_REFERENCE_LABEL: Readonly<Record<SuspicionReference, string>> = {
  STORE_AVERAGE: 'Média da loja',
  FLOOR: 'Piso',
};

export const SUSPICION_STATUS_LABEL: Readonly<Record<OperatorSuspicion['status'], string>> = {
  OPEN: 'Aberta',
  CONFIRMED: 'Confirmada',
  DISMISSED: 'Descartada',
};

export const SUSPICION_STATUS_TONE: Readonly<Record<OperatorSuspicion['status'], Tone>> = {
  OPEN: 'warn',
  CONFIRMED: 'bad',
  DISMISSED: 'neutral',
};
