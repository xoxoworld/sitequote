import { z } from 'zod';

/** A blank value (`KEY=` in an env file) counts as unset. */
const blankIsUnset = (v: unknown) => (v === '' ? undefined : v);

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z
      .string({ error: 'is required' })
      .regex(
        /^postgres(ql)?:\/\//,
        'must be a postgres:// or postgresql:// URL',
      ),
    REDIS_URL: z
      .string({ error: 'is required' })
      .regex(/^rediss?:\/\//, 'must be a redis:// or rediss:// URL'),
    JWT_SECRET: z
      .string({ error: 'is required' })
      .min(32, 'must be at least 32 characters'),
    // Company sign-up is off unless turned on: production companies come from seeds and invites.
    SIGNUP_ENABLED: z
      .enum(['true', 'false'], { error: 'must be true or false' })
      .default('false')
      .transform((v) => v === 'true'),
    // Resets the demo company at start and every day at 04:00 KST. Off unless turned on.
    DEMO_ENABLED: z
      .enum(['true', 'false'], { error: 'must be true or false' })
      .default('false')
      .transform((v) => v === 'true'),
    // Proxies in front of the API (Render: 3). Rate limits key on the client IP they forward;
    // 0 ignores X-Forwarded-For, so clients cannot spoof it.
    TRUST_PROXY_HOPS: z.coerce
      .number({ error: 'must be a whole number' })
      .int()
      .min(0)
      .max(5)
      .default(0),
    // Shared with the web app, which sends it with each browser's address so rate limits count
    // people, not the web server. Unset: the forwarded address is ignored.
    WEB_PROXY_SECRET: z
      .string()
      .min(32, 'must be at least 32 characters')
      .optional(),
    // Derives customer link tokens from link ids (the database keeps only their hashes).
    LINK_SECRET: z
      .string({ error: 'is required' })
      .min(32, 'must be at least 32 characters'),
    // Where customer links point: ${PUBLIC_WEB_URL}/q/<token>.
    PUBLIC_WEB_URL: z
      .string()
      .regex(
        /^https?:\/\/[^/]+(\/.*[^/])?$/,
        'must be an http(s) URL without a trailing slash',
      )
      .default('http://localhost:3000'),
    // log: print instead of sending (development); memory: keep for tests; resend: send.
    MAIL_DRIVER: z.enum(['log', 'memory', 'resend']).default('log'),
    RESEND_API_KEY: z.string().min(1).optional(),
    MAIL_FROM: z.string().min(3).optional(),
    // The queue worker runs inside the API process unless turned off (to split it out later).
    WORKER_ENABLED: z
      .enum(['true', 'false'], { error: 'must be true or false' })
      .default('true')
      .transform((v) => v === 'true'),
    // Redis key prefix for the queues; tests use one per app.
    QUEUE_PREFIX: z
      .string()
      .regex(/^[a-z0-9_-]+$/)
      .default('sitequote'),
    // S3-compatible file storage: SeaweedFS locally (docker compose), Cloudflare R2 in production.
    S3_ENDPOINT: z
      .string()
      .regex(/^https?:\/\//, 'must be an http(s) URL')
      .default('http://localhost:8333'),
    S3_REGION: z.string().min(1).default('auto'),
    S3_BUCKET: z
      .string()
      .regex(
        /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/,
        'must be a valid bucket name',
      )
      .default('sitequote'),
    // Development defaults only; production must set real keys.
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    // How long one storage request may take before it is given up (and retried by the SDK).
    S3_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(120_000)
      .default(15_000),
    // Key prefix for every stored file ("" or ending in "/"); tests use one per app.
    STORAGE_PREFIX: z
      .string()
      .regex(/^([A-Za-z0-9_-]+\/)*$/, 'must be empty or end with /')
      .default(''),
    // Toss Payments. Payments are on only when both keys are test keys; unset keeps them off.
    TOSS_CLIENT_KEY: z.preprocess(blankIsUnset, z.string().min(1).optional()),
    TOSS_SECRET_KEY: z.preprocess(blankIsUnset, z.string().min(1).optional()),
    TOSS_API_URL: z
      .string()
      .regex(
        /^https?:\/\/[^/]+$/,
        'must be an http(s) URL without a trailing slash',
      )
      .default('https://api.tosspayments.com'),
    // How long one Toss request may take before it is given up.
    TOSS_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(120_000)
      .default(30_000),
    // The billing service (stage 10). Claims are on only when both are set.
    BILLING_URL: z.preprocess(
      blankIsUnset,
      z
        .string()
        .regex(
          /^https?:\/\/[^/]+$/,
          'must be an http(s) URL without a trailing slash',
        )
        .optional(),
    ),
    BILLING_HMAC_SECRET: z.preprocess(
      blankIsUnset,
      z.string().min(32, 'must be at least 32 characters').optional(),
    ),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      for (const key of ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const)
        if (!env[key])
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required in production',
          });
    }
    if (env.MAIL_DRIVER !== 'resend') return;
    if (!env.RESEND_API_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'is required when MAIL_DRIVER=resend',
      });
    if (!env.MAIL_FROM)
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_FROM'],
        message: 'is required when MAIL_DRIVER=resend',
      });
  });

const withDevKeys = envSchema.transform((env) => ({
  ...env,
  S3_ACCESS_KEY_ID: env.S3_ACCESS_KEY_ID ?? 'dev',
  S3_SECRET_ACCESS_KEY: env.S3_SECRET_ACCESS_KEY ?? 'dev',
}));

export type Env = z.output<typeof withDevKeys>;

/**
 * Validates process env at boot (ConfigModule `validate`). Throws one error that names
 * every bad variable, so a misconfigured deploy fails fast instead of starting on defaults.
 */
export function parseEnv(raw: Record<string, unknown>): Env {
  const result = withDevKeys.safeParse(raw);
  if (result.success) return result.data;
  const problems = result.error.issues.map(
    (i) => `${i.path.join('.')}: ${i.message}`,
  );
  throw new Error(`Invalid environment:\n- ${problems.join('\n- ')}`);
}
