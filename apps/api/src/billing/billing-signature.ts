import { createHash, createHmac } from 'node:crypto';

/**
 * The billing service's request signature: hex HMAC-SHA256 over
 * `ts\nMETHOD\npath\nhex(sha256(body))`, path without the query.
 */
export function signBilling(
  secret: string,
  ts: number,
  method: string,
  path: string,
  body: string,
): string {
  const bodyHash = createHash('sha256').update(body).digest('hex');
  return createHmac('sha256', secret)
    .update(`${ts}\n${method}\n${path}\n${bodyHash}`)
    .digest('hex');
}
