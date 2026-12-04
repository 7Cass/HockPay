import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('load-env', () => {
  const originalCwd = process.cwd();
  const touched = ['THROTTLE_LOGIN_LIMIT', 'HOCKPAY_LOAD_ENV_PROBE'];
  const saved = Object.fromEntries(
    touched.map((key) => [key, process.env[key]]),
  );

  afterEach(() => {
    process.chdir(originalCwd);
    for (const key of touched) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    jest.resetModules();
  });

  it('makes a .env value visible to the throttle limits read at load time', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hockpay-load-env-'));
    writeFileSync(join(dir, '.env'), 'THROTTLE_LOGIN_LIMIT=3\n');
    delete process.env.THROTTLE_LOGIN_LIMIT;
    process.chdir(dir);

    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('./load-env');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const throttle = require('./common/throttle-config') as {
        THROTTLE_LOGIN_LIMIT: number;
      };
      expect(throttle.THROTTLE_LOGIN_LIMIT).toBe(3);
    });
  });

  it('lets a variable already in the environment win over the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hockpay-load-env-'));
    writeFileSync(join(dir, '.env'), 'HOCKPAY_LOAD_ENV_PROBE=from-file\n');
    process.env.HOCKPAY_LOAD_ENV_PROBE = 'from-env';
    process.chdir(dir);

    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('./load-env');
    });

    expect(process.env.HOCKPAY_LOAD_ENV_PROBE).toBe('from-env');
  });

  it('is the first module main.ts loads', () => {
    // Anything imported before it -- AppModule and the controllers with their
    // `@Throttle` constants -- would be evaluated without the .env values.
    const main = readFileSync(join(__dirname, 'main.ts'), 'utf8');
    const firstImport = main.match(/^import .*$/m)?.[0];

    expect(firstImport).toBe("import './load-env';");
  });
});
