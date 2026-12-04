import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

/**
 * The same files, in the same order, as `ConfigModule.forRoot({ envFilePath })`
 * in `app.module.ts`.
 */
export const ENV_FILE_PATHS = ['.env', '../../.env'];

/**
 * Loads the `.env` files into `process.env` before any other module of the
 * API is evaluated.
 *
 * `ConfigModule.forRoot` only runs when `AppModule` is decorated, which is
 * after every module it imports has been loaded -- and constants such as the
 * `@Throttle` limits are read from `process.env` at load time. Without this,
 * a value set only in `.env` reached `ConfigService` but never those
 * constants. Precedence matches `ConfigModule`: a variable already in the
 * environment wins, then the first file that defines it.
 */
export function loadEnvFiles(paths: readonly string[] = ENV_FILE_PATHS): void {
  for (const path of paths) {
    if (!existsSync(path)) {
      continue;
    }

    const values = parseEnv(readFileSync(path, 'utf8'));

    for (const [key, value] of Object.entries(values)) {
      if (process.env[key] === undefined && value !== undefined) {
        process.env[key] = value;
      }
    }
  }
}

loadEnvFiles();
