import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/**
 * A fronteira do visitante, como teste: a mesma regra de `admin/` e
 * `merchant/` (ADR 0009). A landing e a entrada falam com o resto do app só
 * por `domain/api-contracts.ts`, e nunca com o console ou com a mesa.
 */

const VISITOR = findVisitorDir();

const isPackage = (specifier: string) => !specifier.startsWith('.');

describe('fronteira do visitante', () => {
  const files = walk(VISITOR).filter((file) => file.endsWith('.ts'));

  it('encontra os arquivos do visitante', () => {
    // Guarda contra o próprio teste: caminho errado passaria em tudo calado.
    expect(files.length).toBeGreaterThan(0);
  });

  it('só a costura aponta para fora de visitor/', () => {
    const leaks = files.flatMap((file) =>
      importsOf(file)
        .filter((specifier) => !isPackage(specifier))
        .filter((specifier) =>
          relative(VISITOR, resolve(dirname(file), specifier)).startsWith('..'),
        )
        .map((specifier) => `${relative(VISITOR, file)} -> ${specifier}`),
    );

    expect(leaks.filter((leak) => !leak.startsWith('domain/api-contracts.ts'))).toEqual([]);
  });

  it('nem a costura traz peça do console ou da mesa', () => {
    const found = files.flatMap((file) =>
      importsOf(file)
        .filter((specifier) => /(^|\/)(admin|merchant)\//.test(specifier))
        .map((specifier) => `${relative(VISITOR, file)} -> ${specifier}`),
    );

    expect(found).toEqual([]);
  });
});

function findVisitorDir(): string {
  const candidates = [
    join(process.cwd(), 'src/app/visitor'),
    join(process.cwd(), 'apps/web/src/app/visitor'),
  ];
  const found = candidates.find((path) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  });

  if (!found) throw new Error(`nao achei visitor/ a partir de ${process.cwd()}`);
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
