import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { IntegrationKeysService } from './integration-keys.service.js';

/** Routes a partner site calls with its key instead of a staff sign-in. */
export const INTEGRATION_PATH = '/v1/integrations/';

type Req = {
  path?: string;
  headers: Record<string, unknown>;
  integration?: IntegrationCaller;
};
export type IntegrationCaller = { keyId: string; tenantId: string };

/** Express matches routes without regard to case, so this must too (or /V1/Integrations/… escapes the per-key limit). */
export function isIntegrationRequest(req: { path?: string }): boolean {
  return req.path?.toLowerCase().startsWith(INTEGRATION_PATH) ?? false;
}

/** The key in `Authorization: Bearer <key>`, or '' when there is none. */
export function bearerKey(req: { headers?: Record<string, unknown> }): string {
  const header = req.headers?.authorization;
  if (typeof header !== 'string') return '';
  const [scheme, key] = header.split(' ');
  return scheme === 'Bearer' && key ? key : '';
}

/**
 * Resolves the company from the key alone; whatever the body says never chooses it. Missing,
 * unknown and revoked keys get the same 401, so a caller cannot tell them apart.
 */
@Injectable()
export class IntegrationKeyGuard implements CanActivate {
  constructor(private readonly keys: IntegrationKeysService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Req>();
    const key = bearerKey(req);
    const found = key ? await this.keys.findActiveByKey(key) : null;
    if (!found) throw new UnauthorizedException();
    await this.keys.touch(found.id, new Date());
    req.integration = { keyId: found.id, tenantId: found.tenantId };
    return true;
  }
}
