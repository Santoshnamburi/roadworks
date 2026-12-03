import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Knex } from 'knex';
import { config } from '../config.js';
import { unauthorized, badRequest } from '../utils/errors.js';
import { randomBytes, createHash } from 'crypto';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export interface TokenPayload {
  uid: number;
  role: string;
  companyId: number | null;
}

function signAccess(payload: TokenPayload): string {
  return jwt.sign(payload, config.jwt.accessSecret, { expiresIn: config.jwt.accessTtl as jwt.SignOptions['expiresIn'] });
}

function signRefresh(payload: TokenPayload): { token: string; jti: string; expiresAt: Date } {
  const jti = randomBytes(16).toString('hex');
  const token = jwt.sign({ ...payload, jti }, config.jwt.refreshSecret, {
    expiresIn: config.jwt.refreshTtl as jwt.SignOptions['expiresIn'],
  });
  const decoded = jwt.decode(token) as { exp: number };
  return { token, jti, expiresAt: new Date(decoded.exp * 1000) };
}

export async function login(db: Knex, username: string, password: string): Promise<AuthTokens> {
  const user = await db('users').where({ username, active: true }).first();
  if (!user) throw unauthorized('Invalid username or password');

  const ok = await bcrypt.compare(password, user.password_hash as string);
  if (!ok) throw unauthorized('Invalid username or password');

  const payload: TokenPayload = {
    uid: user.id as number,
    role: user.role as string,
    companyId: (user.company_id as number) ?? null,
  };

  const accessToken = signAccess(payload);
  const refresh = signRefresh(payload);
  await db('refresh_tokens').insert({
    user_id: user.id,
    jti: hashJti(refresh.jti),
    expires_at: refresh.expiresAt.toISOString(),
    revoked: false,
    created_at: new Date().toISOString(),
  });

  return { accessToken, refreshToken: refresh.token, expiresIn: config.jwt.accessTtl };
}

function hashJti(jti: string): string {
  return createHash('sha256').update(jti).digest('hex');
}

export async function refresh(db: Knex, refreshToken: string): Promise<AuthTokens> {
  let decoded: { uid: number; role: string; companyId: number | null; jti: string; exp: number };
  try {
    decoded = jwt.verify(refreshToken, config.jwt.refreshSecret) as typeof decoded;
  } catch {
    throw unauthorized('Invalid or expired refresh token');
  }

  const stored = await db('refresh_tokens').where({ jti: hashJti(decoded.jti) }).first();
  if (!stored || stored.revoked) throw unauthorized('Refresh token has been revoked');
  if (new Date(stored.expires_at as string).getTime() <= Date.now()) {
    throw unauthorized('Refresh token has expired');
  }

  // Rotation: revoke the presented token, issue a fresh pair.
  await db('refresh_tokens').where({ id: stored.id }).update({ revoked: true });

  const payload: TokenPayload = { uid: decoded.uid, role: decoded.role, companyId: decoded.companyId };
  const accessToken = signAccess(payload);
  const refresh2 = signRefresh(payload);
  await db('refresh_tokens').insert({
    user_id: decoded.uid,
    jti: hashJti(refresh2.jti),
    expires_at: refresh2.expiresAt.toISOString(),
    revoked: false,
    created_at: new Date().toISOString(),
  });
  return { accessToken, refreshToken: refresh2.token, expiresIn: config.jwt.accessTtl };
}

export function verifyAccess(token: string): TokenPayload {
  try {
    const decoded = jwt.verify(token, config.jwt.accessSecret) as TokenPayload;
    return decoded;
  } catch {
    throw unauthorized('Invalid or expired access token');
  }
}

export async function changePassword(db: Knex, userId: number, current: string, next: string): Promise<void> {
  const user = await db('users').where({ id: userId }).first();
  if (!user) throw badRequest('User not found');
  const ok = await bcrypt.compare(current, user.password_hash as string);
  if (!ok) throw badRequest('Current password is incorrect');
  const hash = await bcrypt.hash(next, 10);
  await db('users').where({ id: userId }).update({ password_hash: hash });
}
