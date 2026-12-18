import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { TossClient } from './toss.client.js';

function start(keys: { client?: string; secret?: string }) {
  const client = new TossClient({
    get: (key: string) =>
      ({
        TOSS_CLIENT_KEY: keys.client,
        TOSS_SECRET_KEY: keys.secret,
        TOSS_API_URL: 'http://localhost:1',
        TOSS_TIMEOUT_MS: 1000,
      })[key],
  } as unknown as ConfigService<Env, true>);
  client.onModuleInit();
}

describe('TossClient start-up warning', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('warns once, without the keys, when they are not test keys', () => {
    start({ client: 'live_ck_abc', secret: 'live_sk_def' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toMatch(/live_|abc|def/);
  });

  it('warns when only one key is a test key', () => {
    start({ client: 'test_ck_abc', secret: 'live_sk_def' });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('is quiet for test keys', () => {
    start({ client: 'test_ck_abc', secret: 'test_sk_def' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('is quiet when keys are unset', () => {
    start({});
    start({ client: 'live_ck_abc' });
    expect(warn).not.toHaveBeenCalled();
  });
});
