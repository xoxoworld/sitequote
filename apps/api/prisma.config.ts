import { resolve } from 'node:path';
import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// The repo-root .env holds DATABASE_URL for local development.
config({ path: resolve(import.meta.dirname, '../../.env'), quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Not env(): it throws when unset, and installing the repo to build only the web app (Vercel)
  // generates this client without a database.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
