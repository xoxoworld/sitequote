import { parseEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@h:5432/d',
  REDIS_URL: 'redis://h:6379',
  PORT: '4000',
  JWT_SECRET: 'x'.repeat(32),
  LINK_SECRET: 'l'.repeat(32),
};
const valid = (overrides: Record<string, string | undefined> = {}) => ({
  ...base,
  ...overrides,
});

describe('parseEnv', () => {
  it('parses a valid env and coerces PORT', () => {
    expect(parseEnv(valid())).toEqual({
      NODE_ENV: 'development',
      PORT: 4000,
      DATABASE_URL: 'postgresql://u:p@h:5432/d',
      REDIS_URL: 'redis://h:6379',
      JWT_SECRET: 'x'.repeat(32),
      SIGNUP_ENABLED: false,
      DEMO_ENABLED: false,
      TRUST_PROXY_HOPS: 0,
      LINK_SECRET: 'l'.repeat(32),
      PUBLIC_WEB_URL: 'http://localhost:3000',
      MAIL_DRIVER: 'log',
      WORKER_ENABLED: true,
      QUEUE_PREFIX: 'sitequote',
      S3_ENDPOINT: 'http://localhost:8333',
      S3_REGION: 'auto',
      S3_BUCKET: 'sitequote',
      S3_ACCESS_KEY_ID: 'dev',
      S3_SECRET_ACCESS_KEY: 'dev',
      S3_TIMEOUT_MS: 15000,
      STORAGE_PREFIX: '',
      TOSS_API_URL: 'https://api.tosspayments.com',
      TOSS_TIMEOUT_MS: 30000,
    });
  });

  it('DEMO_ENABLED is true or false, nothing else', () => {
    expect(parseEnv(valid({ DEMO_ENABLED: 'true' })).DEMO_ENABLED).toBe(true);
    expect(() => parseEnv(valid({ DEMO_ENABLED: 'yes' }))).toThrow(
      /DEMO_ENABLED/,
    );
  });

  it('defaults PORT to 4000', () => {
    expect(parseEnv(valid({ PORT: undefined })).PORT).toBe(4000);
  });

  it('names the missing variable', () => {
    expect(() => parseEnv(valid({ DATABASE_URL: undefined }))).toThrow(
      /DATABASE_URL/,
    );
  });

  it('rejects a non-postgres DATABASE_URL', () => {
    expect(() => parseEnv(valid({ DATABASE_URL: 'mysql://x' }))).toThrow(
      /DATABASE_URL/,
    );
  });

  it('rejects a non-redis REDIS_URL', () => {
    expect(() => parseEnv(valid({ REDIS_URL: 'http://x' }))).toThrow(
      /REDIS_URL/,
    );
  });

  it('names every invalid variable at once', () => {
    expect(() => parseEnv({})).toThrow(
      /DATABASE_URL[\s\S]*REDIS_URL|REDIS_URL[\s\S]*DATABASE_URL/,
    );
  });

  it('requires JWT_SECRET of at least 32 characters', () => {
    expect(() => parseEnv(valid({ JWT_SECRET: undefined }))).toThrow(
      /JWT_SECRET/,
    );
    expect(() => parseEnv(valid({ JWT_SECRET: 'x'.repeat(31) }))).toThrow(
      /JWT_SECRET/,
    );
  });

  it('SIGNUP_ENABLED defaults to false', () => {
    expect(parseEnv(valid()).SIGNUP_ENABLED).toBe(false);
  });

  it('SIGNUP_ENABLED=true parses to true', () => {
    expect(parseEnv(valid({ SIGNUP_ENABLED: 'true' })).SIGNUP_ENABLED).toBe(
      true,
    );
    expect(() => parseEnv(valid({ SIGNUP_ENABLED: 'yes' }))).toThrow(
      /SIGNUP_ENABLED/,
    );
  });

  it('TRUST_PROXY_HOPS defaults to 0 and accepts a hop count', () => {
    expect(parseEnv(valid()).TRUST_PROXY_HOPS).toBe(0);
    expect(parseEnv(valid({ TRUST_PROXY_HOPS: '1' })).TRUST_PROXY_HOPS).toBe(1);
    expect(() => parseEnv(valid({ TRUST_PROXY_HOPS: 'true' }))).toThrow(
      /TRUST_PROXY_HOPS/,
    );
  });

  it('WEB_PROXY_SECRET is optional', () => {
    expect(parseEnv(valid()).WEB_PROXY_SECRET).toBeUndefined();
    expect(
      parseEnv(valid({ WEB_PROXY_SECRET: 's'.repeat(32) })).WEB_PROXY_SECRET,
    ).toBe('s'.repeat(32));
  });

  it('WEB_PROXY_SECRET shorter than 32 characters is rejected', () => {
    expect(() => parseEnv(valid({ WEB_PROXY_SECRET: 'short' }))).toThrow(
      /WEB_PROXY_SECRET/,
    );
  });

  it('LINK_SECRET is required and at least 32 characters', () => {
    expect(() => parseEnv(valid({ LINK_SECRET: undefined }))).toThrow(
      /LINK_SECRET/,
    );
    expect(() => parseEnv(valid({ LINK_SECRET: 'short' }))).toThrow(
      /LINK_SECRET/,
    );
  });

  it('MAIL_DRIVER resend needs RESEND_API_KEY and MAIL_FROM', () => {
    expect(() => parseEnv(valid({ MAIL_DRIVER: 'resend' }))).toThrow(
      /RESEND_API_KEY/,
    );
    expect(() =>
      parseEnv(valid({ MAIL_DRIVER: 'resend', RESEND_API_KEY: 're_x' })),
    ).toThrow(/MAIL_FROM/);
    const env = parseEnv(
      valid({
        MAIL_DRIVER: 'resend',
        RESEND_API_KEY: 're_x',
        MAIL_FROM: 'a <a@b.kr>',
      }),
    );
    expect(env.MAIL_DRIVER).toBe('resend');
  });

  it('WORKER_ENABLED=false turns the worker off', () => {
    expect(parseEnv(valid({ WORKER_ENABLED: 'false' })).WORKER_ENABLED).toBe(
      false,
    );
  });

  it('PUBLIC_WEB_URL must be an http(s) URL without a trailing slash', () => {
    expect(() => parseEnv(valid({ PUBLIC_WEB_URL: 'ftp://x' }))).toThrow(
      /PUBLIC_WEB_URL/,
    );
    expect(() => parseEnv(valid({ PUBLIC_WEB_URL: 'https://x.kr/' }))).toThrow(
      /PUBLIC_WEB_URL/,
    );
  });

  it('billing is optional: a URL without a trailing slash and a 32-character secret', () => {
    const env = parseEnv(valid());
    expect(env.BILLING_URL).toBeUndefined();
    expect(env.BILLING_HMAC_SECRET).toBeUndefined();
    const set = parseEnv(
      valid({
        BILLING_URL: 'https://b.example',
        BILLING_HMAC_SECRET: 's'.repeat(32),
      }),
    );
    expect(set.BILLING_URL).toBe('https://b.example');
    expect(parseEnv(valid({ BILLING_URL: '' })).BILLING_URL).toBeUndefined();
    expect(() =>
      parseEnv(valid({ BILLING_URL: 'https://b.example/' })),
    ).toThrow(/BILLING_URL/);
    expect(() =>
      parseEnv(valid({ BILLING_HMAC_SECRET: 's'.repeat(31) })),
    ).toThrow(/BILLING_HMAC_SECRET/);
  });

  it('Toss keys are optional; URL and timeout have defaults', () => {
    const env = parseEnv(valid());
    expect(env.TOSS_CLIENT_KEY).toBeUndefined();
    expect(env.TOSS_SECRET_KEY).toBeUndefined();
    expect(env.TOSS_API_URL).toBe('https://api.tosspayments.com');
    expect(env.TOSS_TIMEOUT_MS).toBe(30000);
    const set = parseEnv(
      valid({
        TOSS_CLIENT_KEY: 'test_ck_x',
        TOSS_SECRET_KEY: 'test_sk_x',
        TOSS_TIMEOUT_MS: '5000',
      }),
    );
    expect(set.TOSS_CLIENT_KEY).toBe('test_ck_x');
    expect(set.TOSS_TIMEOUT_MS).toBe(5000);
  });

  it('treats blank Toss keys as unset', () => {
    const env = parseEnv(valid({ TOSS_CLIENT_KEY: '', TOSS_SECRET_KEY: '' }));
    expect(env.TOSS_CLIENT_KEY).toBeUndefined();
    expect(env.TOSS_SECRET_KEY).toBeUndefined();
  });

  it('S3 keys are required in production', () => {
    expect(() => parseEnv(valid({ NODE_ENV: 'production' }))).toThrow(
      /S3_ACCESS_KEY_ID[\s\S]*S3_SECRET_ACCESS_KEY/,
    );
    expect(
      parseEnv(
        valid({
          NODE_ENV: 'production',
          S3_ACCESS_KEY_ID: 'key',
          S3_SECRET_ACCESS_KEY: 'secret',
        }),
      ).S3_ACCESS_KEY_ID,
    ).toBe('key');
  });
});
