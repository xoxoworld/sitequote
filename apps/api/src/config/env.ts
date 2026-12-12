import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z
    .string({ error: 'is required' })
    .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// or postgresql:// URL'),
  REDIS_URL: z
    .string({ error: 'is required' })
    .regex(/^rediss?:\/\//, 'must be a redis:// or rediss:// URL'),
  JWT_SECRET: z.string({ error: 'is required' }).min(32, 'must be at least 32 characters'),
  // Company sign-up is off unless turned on: production companies come from seeds and invites.
  SIGNUP_ENABLED: z
    .enum(['true', 'false'], { error: 'must be true or false' })
    .default('false')
    .transform((v) => v === 'true'),
});

export type Env = z.output<typeof envSchema>;

/**
 * Validates process env at boot (ConfigModule `validate`). Throws one error that names
 * every bad variable, so a misconfigured deploy fails fast instead of starting on defaults.
 */
export function parseEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid environment:\n- ${problems.join('\n- ')}`);
}
