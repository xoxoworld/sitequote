import { config } from 'dotenv';
import { defineConfig, env } from 'prisma/config';

// The repo-root .env holds DATABASE_URL for local development.
config({ path: '../../.env', quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: env('DATABASE_URL') },
});
