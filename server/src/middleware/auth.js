import jwt from 'jsonwebtoken';
import { db } from '../db/database.js';

const secret = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? null : 'dev-only-secret-change-me');
if (!secret) throw new Error('JWT_SECRET est obligatoire en production.');

const COOKIE_NAME = 'tat_session';
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function signSession(user) {
  return jwt.sign({ sub: user.id, role: user.role, agencyId: user.agency_id, provinceId: user.province_id, ver: user.token_version }, secret, { expiresIn: '12h' });
}

export function setSessionCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production',
    maxAge: MAX_AGE_MS,
    path: '/'
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

export function requireAuth(req, res, next) {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return res.status(401).json({ error: 'Authentification requise.' });
  try {
    const payload = jwt.verify(token, secret);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(payload.sub));
    if (!user || user.status !== 'ACTIVE' || user.token_version !== payload.ver) {
      return res.status(401).json({ error: 'Session invalide ou expirée.' });
    }
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Session invalide ou expirée.' });
  }
}

export function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentification requise.' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Permission insuffisante.' });
    next();
  };
}

export const STAFF_ROLES = ['ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER', 'AGENT'];
export const CASH_ROLES = ['ADMIN', 'AGENCY_MANAGER', 'AGENT'];

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    fullName: user.full_name,
    identifier: user.identifier,
    email: user.email,
    phone: user.phone,
    role: user.role,
    agencyId: user.agency_id,
    provinceId: user.province_id,
    clientId: user.client_id,
    status: user.status,
    kycStatus: user.kyc_status,
    lastLoginAt: user.last_login_at
  };
}
