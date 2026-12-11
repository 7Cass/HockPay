import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * O dominio nao depende da aplicacao: entidades, politicas e portas de
 * repositorio sao o que a aplicacao usa, nunca o contrario. Uma porta que o
 * dominio precisa (como as do Unit of Work) mora em domain/repositories.
 */
describe('core layering', () => {
  it('keeps domain/ free of imports from application/', () => {
    const domainDir = __dirname;
    const offenders = sourceFiles(domainDir).flatMap((file) =>
      importSpecifiers(readFileSync(file, 'utf8'))
        .filter((specifier) => /(^|\/)application(\/|$)/.test(specifier))
        .map((specifier) => `${relative(domainDir, file)} -> ${specifier}`),
    );

    expect(offenders).toEqual([]);
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

function importSpecifiers(source: string): string[] {
  return [...source.matchAll(/^\s*(?:import|export)\b[^;]*?from\s+'([^']+)'/gms)].map(
    (match) => match[1],
  );
}
