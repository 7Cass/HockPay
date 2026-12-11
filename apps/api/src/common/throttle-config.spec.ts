describe('throttle-config', () => {
  const saved = process.env.THROTTLE_PUBLIC_MUTATION_LIMIT;

  afterEach(() => {
    if (saved === undefined) delete process.env.THROTTLE_PUBLIC_MUTATION_LIMIT;
    else process.env.THROTTLE_PUBLIC_MUTATION_LIMIT = saved;
    jest.resetModules();
  });

  function loadPublicMutationLimit(): number {
    let limit = 0;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const config = require('./throttle-config') as {
        THROTTLE_PUBLIC_MUTATION_LIMIT: number;
      };
      limit = config.THROTTLE_PUBLIC_MUTATION_LIMIT;
    });
    return limit;
  }

  it('caps public mutations at 10 per window by default', () => {
    delete process.env.THROTTLE_PUBLIC_MUTATION_LIMIT;

    expect(loadPublicMutationLimit()).toBe(10);
  });

  it('lets the environment raise the public mutation cap, like the other limits', () => {
    process.env.THROTTLE_PUBLIC_MUTATION_LIMIT = '500';

    expect(loadPublicMutationLimit()).toBe(500);
  });
});
