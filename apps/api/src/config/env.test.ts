import { parseEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@h:5432/d',
  REDIS_URL: 'redis://h:6379',
  PORT: '4000',
  JWT_SECRET: 'x'.repeat(32),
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
      TRUST_PROXY_HOPS: 0,
    });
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
});
