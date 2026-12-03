import type { Request, Response, NextFunction } from 'express';
import { forbidden } from '../utils/errors.js';

/** Server-side role-based access control, enforced on every endpoint. */
export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      next(forbidden('Authentication required'));
      return;
    }
    if (!roles.includes(user.role)) {
      next(forbidden(`Role ${user.role} is not permitted to perform this action`));
      return;
    }
    next();
  };
}
