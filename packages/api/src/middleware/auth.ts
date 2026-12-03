import type { Request, Response, NextFunction } from 'express';
import type { Knex } from 'knex';
import { verifyAccess, type TokenPayload } from '../services/auth.js';
import { unauthorized } from '../utils/errors.js';
import type { CurrentUser } from '../services/grievances.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: CurrentUser;
      tokenPayload?: TokenPayload;
    }
  }
}

export function createAuthMiddleware(db: Knex) {
  return async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      const header = req.headers.authorization;
      if (!header || !header.startsWith('Bearer ')) {
        throw unauthorized('Missing bearer token');
      }
      const token = header.slice(7);
      const payload = verifyAccess(token);

      // Re-load the user so role/company changes and deactivation are enforced
      // server-side on every request (RBAC is not trusted from the token alone).
      const user = await db('users')
        .where({ id: payload.uid, active: true })
        .select('id', 'username', 'display_name', 'role', 'company_id')
        .first();
      if (!user) throw unauthorized('User is not active or no longer exists');

      req.user = {
        id: user.id as number,
        role: user.role as string,
        company_id: (user.company_id as number) ?? null,
        display_name: user.display_name as string,
      };
      req.tokenPayload = payload;
      next();
    } catch (err) {
      next(err as Error);
    }
  };
}
