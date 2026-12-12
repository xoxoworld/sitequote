import { createTestApp } from './app.js';

describe('createTestApp', () => {
  afterEach(() => {
    vi.doUnmock('../../src/app.module.js');
  });

  it('restores env when the app fails to start', async () => {
    const before = process.env.REDIS_URL;
    // A failing import stands in for any compile/init failure (bad env, a provider that throws).
    vi.doMock('../../src/app.module.js', () => {
      throw new Error('app failed to start');
    });
    await expect(
      createTestApp({ REDIS_URL: 'redis://overridden:1' }),
    ).rejects.toThrow();
    expect(process.env.REDIS_URL).toBe(before);
  });
});
