import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/**
 * A fronteira da mesa, como teste.
 *
 * A ADR 0009 diz duas coisas sobre `admin/`: ela fala com o resto do app por um
 * arquivo só, `domain/api-contracts.ts`, e a sessão da mesa não reusa nada da do
 * lojista (guard, layout, serviço de sessão). As duas já foram quebradas em
 * silêncio uma vez — o shell importava o `SessionSyncService` do lojista, e a
 * aba da mesa recarregava quando um lojista entrava noutra aba. Este arquivo
 * varre os imports da pasta e falha quando isso volta.
 *
 * Os specs ficam de fora das duas regras de import, de propósito: provar que a
 * mesa não mexe na sessão do lojista pede instanciar a sessão do lojista no
 * teste. O que não pode depender dela é o código que vai para o bundle.
 */

const ADMIN = findAdminDir();
const APP = dirname(ADMIN);

/** Pacote externo (`@angular/core`, `rxjs`) — nada a ver com a fronteira. */
const isPackage = (specifier: string) => !specifier.startsWith('.');

/**
 * O que é do lojista fora de `merchant/`: a sessão, a loja e o ambiente da
 * sessão, e os guards. Caminhos relativos a `app/`, sem extensão.
 */
const MERCHANT_SESSION = [
  'core/services/auth.service',
  'core/services/session-sync.service',
  'core/services/store.service',
  'core/services/environment.service',
  'core/services/merchant.service',
  'core/guards/',
  'merchant/',
];

describe('fronteira da mesa', () => {
  const all = walk(ADMIN);
  const files = all.filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'));
  const styles = all.filter((file) => file.endsWith('.css'));

  it('encontra os arquivos da mesa', () => {
    // Guarda contra o próprio teste: caminho errado passaria em tudo calado.
    expect(files.length).toBeGreaterThan(0);
    expect(styles.length).toBeGreaterThan(0);
  });

  it('só a costura aponta para fora de admin/', () => {
    const leaks = files.flatMap((file) =>
      importsOf(file)
        .filter((specifier) => !isPackage(specifier))
        .filter((specifier) => !inside(resolve(dirname(file), specifier)))
        .map((specifier) => `${short(file)} -> ${specifier}`),
    );

    expect(leaks.filter((leak) => !leak.startsWith('domain/api-contracts.ts'))).toEqual([]);
  });

  it('nem a costura traz a sessão do lojista', () => {
    // A costura passa encanamento HTTP e DTOs; reexportar um serviço com estado
    // do lojista por ela seria a mesma quebra com um passo a mais.
    const found = files.flatMap((file) =>
      importsOf(file)
        .filter((specifier) => !isPackage(specifier))
        .map((specifier) => relative(APP, resolve(dirname(file), specifier)))
        .filter((target) => MERCHANT_SESSION.some((path) => target.startsWith(path)))
        .map((target) => `${short(file)} -> ${target}`),
    );

    expect(found).toEqual([]);
  });

  it('nenhuma peça de tela de fora entra na mesa', () => {
    const forbidden = ['visitor/', 'shared/', 'features/', 'libs/ui', '@spartan-ng', 'ngx-sonner'];
    const found = files.flatMap((file) =>
      importsOf(file)
        .filter((specifier) => forbidden.some((name) => specifier.includes(name)))
        .map((specifier) => `${short(file)} -> ${specifier}`),
    );

    expect(found).toEqual([]);
  });

  it('os tokens da mesa vivem na raiz dela, não no documento', () => {
    // A mesa e o console dividem a origem: um token `--adm-` em `:root` (ou em
    // `html`/`body`) pintaria o console do lojista aberto na outra aba.
    const offenders = [...styles, globalStylesheet()].flatMap((file) =>
      documentTokenRules(readFileSync(file, 'utf8'), 'adm').map(
        (selector) => `${relative(APP, file)} -> ${selector}`,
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

function globalStylesheet(): string {
  return join(dirname(APP), 'styles.css');
}

function findAdminDir(): string {
  const candidates = [
    join(process.cwd(), 'src/app/admin'),
    join(process.cwd(), 'apps/web/src/app/admin'),
  ];
  const found = candidates.find((path) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  });

  if (!found) throw new Error(`nao achei admin/ a partir de ${process.cwd()}`);
  return found;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function importsOf(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1]);
  const dynamic = [...source.matchAll(/import\(\s*'([^']+)'\s*\)/g)].map((match) => match[1]);
  return [...specifiers, ...dynamic];
}

function inside(path: string): boolean {
  const rel = relative(ADMIN, path);
  return !rel.startsWith('..');
}

function short(file: string): string {
  return relative(ADMIN, file);
}
