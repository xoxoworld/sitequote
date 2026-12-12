import { loadRootEnv } from './load-env.js';

// Every integration worker talks to sitequote_test, never the dev database.
loadRootEnv();
if (!process.env.DATABASE_URL_TEST)
  throw new Error('DATABASE_URL_TEST is required for integration tests');
process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
