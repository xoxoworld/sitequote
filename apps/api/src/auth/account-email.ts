import { normalizeEmail } from './normalize-email.js';

/** The account the request body names, in stored form, or '' when it names none. */
export function accountEmail(req: { body?: { email?: unknown } }): string {
  const email = req.body?.email;
  return typeof email === 'string' ? normalizeEmail(email) : '';
}
