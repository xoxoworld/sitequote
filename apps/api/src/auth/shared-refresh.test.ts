import { SharedRefresh, HOLD_MS } from './shared-refresh.js';

describe('SharedRefresh', () => {
  let t = 0;
  const pair = (n: number) => ({ accessToken: `a${n}`, refreshToken: `r${n}` });

  it('callers with one token share one rotation, for 30 seconds after it', async () => {
    let n = 0;
    const run = vi.fn(async () => pair(++n));
    const shared = new SharedRefresh(() => t);
    const [a, b] = await Promise.all([
      shared.refresh('old', run),
      shared.refresh('old', run),
    ]);
    expect(a).toEqual(pair(1));
    expect(b).toEqual(pair(1));
    t += HOLD_MS;
    expect(await shared.refresh('old', run)).toEqual(pair(1));
    t += 1;
    expect(await shared.refresh('old', run)).toEqual(pair(2));
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('different tokens are not shared, and a failure is not held', async () => {
    const shared = new SharedRefresh(() => t);
    const run = vi
      .fn<() => Promise<ReturnType<typeof pair>>>()
      .mockRejectedValueOnce(new Error('refused'))
      .mockResolvedValue(pair(1));
    await expect(shared.refresh('x', run)).rejects.toThrow('refused');
    await shared.refresh('x', run);
    await shared.refresh('y', run);
    expect(run).toHaveBeenCalledTimes(3);
  });
});
