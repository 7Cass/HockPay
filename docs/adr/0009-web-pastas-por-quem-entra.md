# O web se divide em pastas por quem entra, com uma costura so

`apps/web` tem `app/admin/` (a mesa) e `app/merchant/` (o console), e nao apps separados; um app proprio so com motivo de deploy ou de seguranca. Cada pasta fala com o resto do app por um arquivo so, `domain/api-contracts.ts`, que seria o unico a quebrar numa separacao.

- O merchant tem quatro camadas numa direcao so: `domain` <- `data` <- `ui` <- `pages`. Quem garante isso e `boundary.spec.ts`, e nao convencao. `ui` nao faz HTTP; `data` le por `httpResource` e escreve por comando.
- A sessao da mesa nao reusa nada da do lojista (guard, layout, cookie): reusar dissolveria no frontend a fronteira do 0001.
- Tokens de tema ficam na raiz de cada pasta (`.mer-root[data-mer-theme]`), nunca em `:root`, porque a mesa e o console dividem a origem.
