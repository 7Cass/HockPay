const KEY = 'hockpay-session-seen';

/** `null` quando o navegador não deixa olhar. */
function stored(): boolean | null {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return null;
  }
}

/**
 * Se este navegador guarda uma sessão de lojista que ainda não acabou.
 *
 * Os cookies são httpOnly, então a tela só sabe deles perguntando ao servidor, e
 * a pergunta custa três idas quando a resposta é não. Quem nunca entrou não tem
 * o que perguntar. É uma dica para as telas de entrada, nunca a decisão: quem
 * abre o dashboard continua sendo o servidor.
 *
 * Sem `localStorage` (modo anônimo, política) não há dica, e pergunta-se sempre.
 */
export const sessionHint = {
  maybe(): boolean {
    return stored() ?? true;
  },

  /** Para quem só oferece um caminho: sem poder saber, a pessoa é nova. */
  known(): boolean {
    return stored() ?? false;
  },

  remember(): void {
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      // Sem a dica, as telas de entrada perguntam ao servidor.
    }
  },

  forget(): void {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Idem.
    }
  },
};
