// @ts-check
import eslint from '@eslint/js';
import angular from 'angular-eslint';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Os tres prefixos sao de proposito: `app` para o que e compartilhado, `adm`
// para a mesa do operador e `mer` para o console do lojista.
const PREFIXES = ['app', 'adm', 'mer'];

// Sem eslint-plugin-prettier, ao contrario de apps/api: o web ja tem
// `format:check` cobrindo ts, html e css, e rodar o prettier de novo dentro do
// eslint (templates inclusive) so dobraria o custo do gate.
export default tseslint.config(
  {
    ignores: ['eslint.config.mjs', 'dist/**', '.angular/**', 'out-tsc/**'],
  },
  {
    files: ['src/**/*.ts'],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.recommendedTypeChecked,
      ...angular.configs.tsRecommended,
    ],
    // Templates inline (`template: \`...\``) passam pelas regras de .html.
    processor: angular.processInlineTemplates,
    languageOptions: {
      globals: {
        ...globals.browser,
      },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    // Mesmo ponto de partida de apps/api (recommendedTypeChecked), com uma
    // diferenca deliberada: a API desliga `no-explicit-any` e a familia
    // `no-unsafe-*` por causa da fronteira com o Prisma. Aqui nao ha Prisma, o
    // `any` que existia era o `HttpErrorResponse.error` lido na unha, e as
    // regras ficam ligadas para ele nao voltar.
    rules: {
      // Elemento em kebab-case (`adm-panel`); atributo em camelCase, que e o
      // caso dos botoes que se prendem ao nativo (`button[admButton]`).
      '@angular-eslint/component-selector': [
        'error',
        [
          { type: 'element', prefix: PREFIXES, style: 'kebab-case' },
          { type: 'attribute', prefix: PREFIXES, style: 'camelCase' },
        ],
      ],
      '@angular-eslint/directive-selector': [
        'error',
        { type: 'attribute', prefix: PREFIXES, style: 'camelCase' },
      ],
      // `_x` e a convencao do monorepo para parametro ignorado de proposito.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // `Validators.required` e cia. sao estaticos sem `this: void` na tipagem
      // do Angular, e nao usam `this`. Metodo de instancia solto continua
      // barrado, que e o bug que a regra existe para pegar.
      '@typescript-eslint/unbound-method': ['error', { ignoreStatic: true }],
    },
  },
  {
    files: ['src/**/*.spec.ts'],
    rules: {
      // `expect(spy.metodo).toHaveBeenCalled()` e o idioma do vitest; o metodo
      // ali e um mock, nunca e chamado solto.
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  {
    files: ['src/**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
  },
);
