import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/**
 * A fronteira do console, como teste.
 *
 * O PRD desenha quatro camadas numa direção só — `domain` <- `data` <- `ui` <-
 * `pages` — e uma costura única com o resto do app. Desenho que vive só em
 * documento dura até a primeira pressa. Este arquivo varre os imports da pasta
 * e falha quando a direção inverte.
 *
 * O idioma não é novo aqui: a API tem `operator-read-no-secrets.spec.ts`, que
 * percorre as rotas de leitura da mesa por reflexão e falha se alguma passar a
 * devolver segredo. A regra que importa é a que quebra o build.
 */

const MERCHANT = findMerchantDir();

/** Pacote externo (`@angular/core`, `rxjs`) — nada a ver com a fronteira. */
const isPackage = (specifier: string) => !specifier.startsWith('.');

describe('fronteira do console', () => {
  const files = walk(MERCHANT).filter((file) => file.endsWith('.ts'));

  it('encontra os arquivos do console', () => {
    // Guarda contra o próprio teste: caminho errado passaria em tudo calado.
    expect(files.length).toBeGreaterThan(0);
  });

  it('só a costura aponta para fora de merchant/', () => {
    const leaks = files.flatMap((file) =>
      importsOf(file)
        .filter((specifier) => !isPackage(specifier))
        .filter((specifier) => !inside(resolve(dirname(file), specifier)))
        .map((specifier) => `${short(file)} -> ${specifier}`),
    );

    expect(leaks.filter((leak) => !leak.startsWith('domain/api-contracts.ts'))).toEqual([]);
  });

  it('nenhuma peça de tela de fora entra no console', () => {
    const forbidden = [
      'shared/ui',
      'libs/ui',
      '@spartan-ng',
      'ngx-sonner',
      'apexcharts',
      '/admin/',
      '/visitor/',
    ];
    const found = files.flatMap((file) =>
      importsOf(file)
        .filter((specifier) => forbidden.some((name) => specifier.includes(name)))
        .map((specifier) => `${short(file)} -> ${specifier}`),
    );

    expect(found).toEqual([]);
  });

  it('domain/ não conhece Angular', () => {
    // Tipos, vocabulário e regra de leitura. A exceção é a costura, que
    // reexporta serviços — e serviço é Angular por definição.
    const offenders = files
      .filter((file) => short(file).startsWith('domain/'))
      .filter((file) => !short(file).endsWith('api-contracts.ts'))
      .filter((file) => importsOf(file).some((specifier) => specifier.startsWith('@angular/')))
      .map(short);

    expect(offenders).toEqual([]);
  });

  it('ui/ não faz HTTP nem conhece data/', () => {
    const offenders = files
      .filter((file) => short(file).startsWith('ui/'))
      .filter((file) => {
        const specifiers = importsOf(file);
        const source = readFileSync(file, 'utf8');
        return (
          specifiers.some((name) => name.includes('/data/') || name.includes('api-contracts')) ||
          /\b(httpResource|HttpClient|ApiClientService)\b/.test(source)
        );
      })
      .map(short);

    expect(offenders).toEqual([]);
  });

  it('domain/ não conhece data/, ui/, pages/ nem shell/', () => {
    // A seta só aponta para dentro: `domain` é o que as outras camadas leem, e
    // nunca o contrário.
    const offenders = files
      .filter((file) => short(file).startsWith('domain/'))
      .flatMap((file) =>
        importsOf(file)
          .filter((specifier) => !isPackage(specifier))
          .map((specifier) => relative(MERCHANT, resolve(dirname(file), specifier)))
          .filter((target) => /^(data|ui|pages|shell)\//.test(target))
          .map((target) => `${short(file)} -> ${target}`),
      );

    expect(offenders).toEqual([]);
  });

  it('pages/ e shell/ não fazem HTTP', () => {
    // A tela lê por `data/` e escreve por comando de `data/`. Um `HttpClient`
    // aqui seria uma segunda porta para a API, sem o estado de carga, o erro e
    // a invalidação que `data/` já resolve.
    const offenders = files
      .filter((file) => /^(pages|shell)\//.test(short(file)))
      .filter((file) => !file.endsWith('.spec.ts'))
      .filter((file) => {
        const source = readFileSync(file, 'utf8');
        return (
          importsOf(file).some((name) => name.startsWith('@angular/common/http')) ||
          /\b(httpResource|HttpClient|ApiClientService)\b/.test(source)
        );
      })
      .map(short);

    expect(offenders).toEqual([]);
  });

  it('os tokens do console vivem na raiz dele, não no documento', () => {
    // Lojista e mesa dividem a origem: um token `--mer-` em `:root` (ou em
    // `html`/`body`) mudaria a cor da mesa aberta na outra aba.
    const styles = walk(MERCHANT).filter((file) => file.endsWith('.css'));
    const global = join(dirname(dirname(MERCHANT)), 'styles.css');
    const offenders = [...styles, global].flatMap((file) =>
      documentTokenRules(readFileSync(file, 'utf8'), 'mer').map(
        (selector) => `${relative(dirname(MERCHANT), file)} -> ${selector}`,
      ),
    );

    expect(styles.length).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it('data/ não conhece tela', () => {
    const offenders = files
      .filter((file) => short(file).startsWith('data/'))
      .filter((file) =>
        importsOf(file).some((name) => name.includes('/ui/') || name.includes('/pages/')),
      )
      .map(short);

    expect(offenders).toEqual([]);
  });

  it('ninguém chama um recurso como se fosse função', () => {
    // `httpResource` devolve uma **referência**: o valor se lê com `.value()`.
    // Chamar `this.conta()` compila como erro só no build de template, que os
    // specs não rodam — eu cometi esse erro três vezes seguidas antes de
    // transformá-lo em teste. O guarda acha a declaração (`x = algoResource(`)
    // e procura `x()` no componente e no template irmão.
    const offenders: string[] = [];

    // O próprio teste fala sobre o padrão que procura, e os specs declaram
    // dublês — nenhum dos dois é tela. Varrer só o código de produção.
    for (const file of files.filter((path) => !path.endsWith('.spec.ts'))) {
      const source = readFileSync(file, 'utf8');
      const declared = [...source.matchAll(/(\w+)\s*=\s*\w*[Rr]esource\(/g)].map((m) => m[1]);
      if (declared.length === 0) continue;

      const markup = readIfExists(file.replace(/\.ts$/, '.html'));
      const template = file.replace(/\.ts$/, '.html');

      for (const name of declared) {
        const called = new RegExp(`(this\\.)?\\b${name}\\(\\)`);
        if (called.test(source.replace(new RegExp(`${name}\\s*=\\s*\\w*[Rr]esource\\(`), '')))
          offenders.push(`${short(file)} -> ${name}()`);
        else if (markup && called.test(markup)) offenders.push(`${short(template)} -> ${name}()`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it('as folhas globais só publicam classe com prefixo', () => {
    // O console já herdou pele de fora uma vez: o design system antigo tinha 92
    // classes globais sem prefixo (`mark`, `label`, `panel`), e o que o
    // componente não sobrescrevia vazava para dentro dele. As folhas que entram
    // sem encapsulamento (`styles.css` e as que ele importa) só podem falar de
    // `adm-`, `mer-` e `lp-`, que nenhum componente usa por acaso.
    const src = dirname(dirname(MERCHANT));
    const sheets = [
      'styles.css',
      'app/admin/admin.css',
      'app/merchant/merchant.css',
      'app/visitor/visitor.css',
    ];
    const offenders = sheets.flatMap((sheet) =>
      unprefixedSelectors(readFileSync(join(src, sheet), 'utf8')).map(
        (selector) => `${sheet} -> ${selector}`,
      ),
    );

    expect(offenders).toEqual([]);
  });
});

/**
 * Os seletores de documento (`:root`, `html`, `body`) que declaram um token com
 * o prefixo dado. Lê só os blocos mais internos, que é onde moram declarações,
 * depois de tirar os comentários (que citam `:root` para explicar a regra).
 */
function documentTokenRules(css: string, prefix: string): string[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const token = new RegExp(`--${prefix}-[\\w-]+\\s*:`);
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , body]) => token.test(body))
    .map(([, selector]) => selector.trim())
    .filter((selector) => /(^|[\s,>+~(]):root\b|(^|[\s,])(html|body)\b/.test(selector));
}

/**
 * As regras de uma folha global cujo seletor não passa por uma classe com
 * prefixo de superfície. At-rules (`@theme`, `@property`) e os passos de um
 * `@keyframes` não são seletor de elemento e ficam de fora.
 */
function unprefixedSelectors(css: string): string[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...source.matchAll(/([^{}]+)\{[^{}]*\}/g)]
    .map(([, head]) => head.split(';').pop()!.trim())
    .filter((head) => !head.startsWith('@') && !/^(from|to|[\d.]+%)(\s*,|$)/.test(head))
    .flatMap((head) => head.split(',').map((part) => part.trim()))
    .filter((selector) => !/\.(adm|mer|lp)-/.test(selector));
}

function findMerchantDir(): string {
  const candidates = [
    join(process.cwd(), 'src/app/merchant'),
    join(process.cwd(), 'apps/web/src/app/merchant'),
  ];
  const found = candidates.find((path) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  });

  if (!found) throw new Error(`nao achei merchant/ a partir de ${process.cwd()}`);
  return found;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

/** O template irmão de um componente, ou vazio quando ele não existe. */
function readIfExists(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function importsOf(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1]);
  const dynamic = [...source.matchAll(/import\(\s*'([^']+)'\s*\)/g)].map((match) => match[1]);
  return [...specifiers, ...dynamic];
}

function inside(path: string): boolean {
  const rel = relative(MERCHANT, path);
  return !rel.startsWith('..');
}

function short(file: string): string {
  return relative(MERCHANT, file);
}
