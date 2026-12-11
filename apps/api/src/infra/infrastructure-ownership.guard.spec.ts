import { readdirSync, readFileSync, statSync } from 'fs';
import { dirname, relative, resolve } from 'path';
import ts from 'typescript';

/**
 * Irmao de `prisma-provider.guard.spec.ts`: aquele impede que um feature
 * module redeclare `PrismaService`, este impede que redeclare a camada que o
 * `InfrastructureModule` ja possui.
 *
 * Sem isso a duplicacao volta em silencio — era assim que
 * `ITransactionRepository` e `IAccountRepository` acabaram com tres instancias
 * cada e `IUnitOfWork` com nove.
 */
describe('Infrastructure provider ownership', () => {
  it('does not redeclare repository tokens in API business modules', () => {
    expect(
      findOffenders(/^I[A-Z][A-Za-z]*(Repository)$|^IUnitOfWork$/),
    ).toEqual([]);
  });

  it('does not redeclare repository classes in API business modules', () => {
    expect(findOffenders(/^[A-Z][A-Za-z]*Repository$/)).toEqual([]);
  });

  // Os dois testes acima so leem `provide:` dentro de `*.module.ts`. Um
  // provider montado noutro arquivo e espalhado no array escapava: foi assim
  // que o breaker de webhook ganhou um Redis proprio em dois modulos. Aqui a
  // regra e sobre o adapter, onde quer que ele seja montado: feature module
  // injeta, so o InfrastructureModule constroi.
  it('does not build infrastructure adapters or Redis clients in API business modules', () => {
    expect(findAdapterUses('construction')).toEqual([]);
  });

  // `new X` nao e o unico jeito de montar: um adapter listado no `providers`
  // de um feature module e uma instancia a mais, construida pelo Nest. Era
  // assim que o PasswordHasherService existia em tres modulos e o
  // IdempotencyCacheService abria uma conexao Redis fora do dono.
  it('does not register infrastructure adapters in API business modules', () => {
    expect(findAdapterUses('registration')).toEqual([]);
  });
});

/**
 * Onde o codigo de negocio da API mora. `src/infra` e o dono dos adapters, e
 * `src/common` (interceptors, filtros, idempotencia) segue a mesma regra dos
 * feature modules.
 */
const SCANNED_DIRS = ['../modules', '../common'].map((dir) =>
  resolve(__dirname, dir),
);
const API_SRC_DIR = resolve(__dirname, '..');
const INFRA_DIR = __dirname;

const ADAPTER_PACKAGES = new Set(['@hockpay/infrastructure', 'ioredis']);

/** Um import de adapter: dos pacotes de infraestrutura ou de `src/infra`. */
function isAdapterSource(filePath: string, specifier: string): boolean {
  if (ADAPTER_PACKAGES.has(specifier)) return true;
  const target = specifier.startsWith('src/')
    ? resolve(API_SRC_DIR, '..', specifier)
    : specifier.startsWith('.')
      ? resolve(dirname(filePath), specifier)
      : null;
  return target !== null && target.startsWith(`${INFRA_DIR}/`);
}

/** Nomes importados como valor (nao `import type`) de um adapter. */
function adapterNamesImportedBy(
  filePath: string,
  sourceFile: ts.SourceFile,
): Set<string> {
  const adapterNames = new Set<string>();
  sourceFile.statements.forEach((statement) => {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !isAdapterSource(filePath, statement.moduleSpecifier.text) ||
      statement.importClause?.isTypeOnly
    ) {
      return;
    }
    const clause = statement.importClause;
    if (clause?.name) adapterNames.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      bindings.elements
        .filter((element) => !element.isTypeOnly)
        .forEach((element) => adapterNames.add(element.name.text));
    }
  });
  return adapterNames;
}

/**
 * `construction`: todo `new X` em codigo de producao cujo `X` e um adapter.
 * `registration`: todo adapter que entra como provider num array `providers`
 * (a classe solta, ou o valor de `provide:`/`useClass:`). Injetar o adapter
 * (`inject: [X]`, parametro de construtor) e o uso certo e nao conta.
 */
function findAdapterUses(
  kind: 'construction' | 'registration',
): { file: string; adapter: string }[] {
  return SCANNED_DIRS.flatMap((scannedDir) =>
    findSourceFiles(scannedDir).flatMap((filePath) => {
      const sourceFile = parse(filePath);
      const adapterNames = adapterNamesImportedBy(filePath, sourceFile);
      const offenders: { file: string; adapter: string }[] = [];
      const report = (node: ts.Expression) => {
        if (ts.isIdentifier(node) && adapterNames.has(node.text)) {
          offenders.push({
            file: relative(API_SRC_DIR, filePath),
            adapter: node.text,
          });
        }
      };

      const visit = (node: ts.Node): void => {
        if (kind === 'construction' && ts.isNewExpression(node)) {
          report(node.expression);
        }
        if (
          kind === 'registration' &&
          ts.isPropertyAssignment(node) &&
          ts.isIdentifier(node.name) &&
          node.name.text === 'providers' &&
          ts.isArrayLiteralExpression(node.initializer)
        ) {
          node.initializer.elements.forEach((element) => {
            if (ts.isObjectLiteralExpression(element)) {
              element.properties.forEach((property) => {
                if (
                  ts.isPropertyAssignment(property) &&
                  ts.isIdentifier(property.name) &&
                  ['provide', 'useClass'].includes(property.name.text)
                ) {
                  report(property.initializer);
                }
              });
            } else {
              report(element);
            }
          });
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
      return offenders;
    }),
  );
}

function findSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const entryPath = resolve(directory, entry);
    if (statSync(entryPath).isDirectory()) {
      return findSourceFiles(entryPath);
    }
    return entry.endsWith('.ts') && !entry.endsWith('.spec.ts')
      ? [entryPath]
      : [];
  });
}

function parse(filePath: string): ts.SourceFile {
  return ts.createSourceFile(
    filePath,
    readFileSync(filePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
}

function findOffenders(
  tokenPattern: RegExp,
): { file: string; token: string }[] {
  const modulesDir = resolve(__dirname, '../modules');
  return findModuleFiles(modulesDir).flatMap((filePath) =>
    findProvidedTokens(filePath)
      .filter((token) => tokenPattern.test(token))
      .map((token) => ({ file: relative(modulesDir, filePath), token })),
  );
}

function findModuleFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const entryPath = resolve(directory, entry);
    if (statSync(entryPath).isDirectory()) {
      return findModuleFiles(entryPath);
    }
    return entry.endsWith('.module.ts') ? [entryPath] : [];
  });
}

/**
 * Coleta o valor de cada `provide:` dentro do array `providers` do @Module.
 * Um `provide` e uma string literal (token de porta) ou um identificador
 * (a propria classe).
 */
function findProvidedTokens(filePath: string): string[] {
  const sourceFile = ts.createSourceFile(
    filePath,
    readFileSync(filePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const tokens: string[] = [];

  const collectFromProviders = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'provide'
    ) {
      if (ts.isStringLiteral(node.initializer)) {
        tokens.push(node.initializer.text);
      } else if (ts.isIdentifier(node.initializer)) {
        tokens.push(node.initializer.text);
      }
    }
    ts.forEachChild(node, collectFromProviders);
  };

  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'providers' &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      node.initializer.elements.forEach(collectFromProviders);
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return tokens;
}
