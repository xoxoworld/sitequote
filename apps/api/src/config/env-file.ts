import { resolve } from 'node:path';

/** The repo-root .env, found from this file's location rather than the working directory. */
export const ROOT_ENV_FILE = resolve(import.meta.dirname, '../../../../.env');
