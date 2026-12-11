# O web se divide em pastas por quem entra, com uma costura so

`apps/web` tem `app/admin/` (a mesa), `app/merchant/` (o console) e `app/visitor/` (quem chega sem sessão: landing, login e cadastro do lojista), e nao apps separados; um app proprio so com motivo de deploy ou de seguranca. Cada pasta fala com o resto do app por um arquivo só, `domain/api-contracts.ts`, que seria o unico a quebrar numa separacao. O que nao e de ninguem (encanamento HTTP, DTOs da API, a sessao do lojista e os guards dela) fica em `core/`.

- O merchant tem quatro camadas numa direção só: `domain` <- `data` <- `ui` <- `pages`. Quem garante isso e `boundary.spec.ts`, e nao convencao. `ui` nao faz HTTP; `data` le por `httpResource` e escreve por comando.
- Cada pasta tem o seu `boundary.spec.ts`: so a costura aponta para fora, e nenhuma pasta importa peca de tela de outra.
- A sessao da mesa nao reusa nada da do lojista (guard, layout, cookie, sincronizacao entre abas): reusar dissolveria no frontend a fronteira do 0001.
- Tokens de tema ficam na raiz de cada pasta (`.mer-root[data-mer-theme]`), nunca em `:root`, porque a mesa e o console dividem a origem. Folha global so publica classe com prefixo de pasta (`adm-`, `mer-`, `lp-`).
