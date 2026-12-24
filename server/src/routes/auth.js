import { Router } from 'express';
import { z } from 'zod';
import { db, audit } from '../db/database.js';
import { requestOtp, consumeOtp } from '../services/otpService.js';
import { normalizeIdentifier, channelForIdentifier } from '../utils/otp.js';
import { requireAuth, publicUser, signSession, setSessionCookie, clearSessionCookie } from '../middleware/auth.js';

const router = Router();

const requestSchema = z.object({
  identifier: z.string().min(3).max(254),
  purpose: z.enum(['REGISTER', 'LOGIN'])
});

const verifySchema = z.object({
  identifier: z.string().min(3).max(254),
  purpose: z.enum(['REGISTER', 'LOGIN']),
  code: z.string().regex(/^\d{6}$/),
  fullName: z.string().min(2).max(160).optional(),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  acceptedRules: z.boolean().optional()
});

function ageFromBirthDate(birthDate) {
  const birth = new Date(`${birthDate}T00:00:00.000Z`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - birth.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}

function userByIdentifier(identifier) {
  return db.prepare('SELECT * FROM users WHERE identifier = ?').get(identifier);
}

router.post('/request-code', async (req, res, next) => {
  try {
    const { identifier: rawIdentifier, purpose } = requestSchema.parse(req.body);
    const identifier = normalizeIdentifier(rawIdentifier);
    const existing = userByIdentifier(identifier);
    if (purpose === 'REGISTER' && existing) {
      return res.status(409).json({ error: 'Un compte existe déjà avec cet identifiant. Utilisez la connexion.' });
    }
    if (purpose === 'LOGIN' && !existing) {
      return res.status(404).json({ error: 'Aucun compte associé à cet identifiant.' });
    }
    if (existing?.status === 'SUSPENDED') {
      return res.status(403).json({ error: 'Ce compte est suspendu.' });
    }
    const result = await requestOtp({ identifier, purpose, ip: req.ip });
    audit({ actorUserId: existing?.id || null, action: `OTP_${purpose}_REQUESTED`, entityType: 'USER', entityId: existing?.id || identifier, ip: req.ip });
    res.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    next(error);
  }
});

router.post('/verify', (req, res, next) => {
  try {
    const { identifier: rawIdentifier, purpose, code, fullName, birthDate, acceptedRules } = verifySchema.parse(req.body);
    const identifier = normalizeIdentifier(rawIdentifier);
    if (purpose === 'REGISTER') {
      if (!fullName || !birthDate || acceptedRules !== true) {
        return res.status(400).json({ error: 'Nom, date de naissance et acceptation des règles sont obligatoires.' });
      }
      const age = ageFromBirthDate(birthDate);
      if (age === null || age < 18) return res.status(400).json({ error: 'Vous devez avoir au moins 18 ans pour créer un compte.' });
    }
    const otp = consumeOtp({ identifier, purpose, code });
    if (!otp.ok) {
      const messages = {
        NOT_FOUND: 'Aucun code valide. Demandez un nouveau code.',
        EXPIRED: 'Le code a expiré. Demandez un nouveau code.',
        TOO_MANY_ATTEMPTS: 'Trop de tentatives. Demandez un nouveau code.',
        INVALID: 'Code incorrect.'
      };
      return res.status(401).json({ error: messages[otp.reason] || 'Code invalide.' });
    }

    let user = userByIdentifier(identifier);
    if (purpose === 'REGISTER') {
      if (user) return res.status(409).json({ error: 'Un compte existe déjà avec cet identifiant.' });
      const channel = channelForIdentifier(identifier);
      const timestamp = new Date().toISOString();
      const result = db.prepare(`INSERT INTO users(full_name,identifier,email,phone,role,status,kyc_status,birth_date,adult_confirmed_at,rules_accepted_at,created_at,updated_at)
        VALUES (?,?,?,?, 'CUSTOMER','ACTIVE','UNVERIFIED',?,?,?, ?,?)`).run(
        fullName.trim(),
        identifier,
        channel === 'email' ? identifier : null,
        channel === 'phone' ? identifier : null,
        birthDate,
        timestamp,
        timestamp,
        timestamp,
        timestamp
      );
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
      const clientTimestamp = new Date().toISOString();
      try {
        const clientInsert = db.prepare(`INSERT INTO clients(full_name,phone,email,birth_date,kyc_status,risk_level,status,created_by_user_id,created_at,updated_at)
          VALUES (?,?,?,?, 'UNVERIFIED','LOW','ACTIVE',?,?,?)`).run(
          fullName.trim(), identifier, channel === 'email' ? identifier : null, birthDate || null,
          user.id, clientTimestamp, clientTimestamp
        );
        db.prepare('UPDATE users SET client_id = ?, updated_at = ? WHERE id = ?')
          .run(Number(clientInsert.lastInsertRowid), clientTimestamp, user.id);
      } catch (clientError) {
        if (clientError.code === 'SQLITE_CONSTRAINT_UNIQUE') {
          const existingClient = db.prepare('SELECT id FROM clients WHERE phone = ?').get(identifier);
          if (existingClient) {
            db.prepare('UPDATE users SET client_id = ?, updated_at = ? WHERE id = ?')
              .run(existingClient.id, clientTimestamp, user.id);
          }
        }
      }
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      audit({ actorUserId: user.id, action: 'USER_REGISTERED', entityType: 'USER', entityId: user.id, ip: req.ip });
    } else {
      if (!user || user.status !== 'ACTIVE') return res.status(403).json({ error: 'Compte introuvable ou suspendu.' });
      db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?')
        .run(new Date().toISOString(), new Date().toISOString(), user.id);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      audit({ actorUserId: user.id, action: 'USER_LOGIN', entityType: 'USER', entityId: user.id, ip: req.ip });
    }

    const token = signSession(user);
    setSessionCookie(res, token);
    res.json({ user: publicUser(user) });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    next(error);
  }
});

router.post('/logout', requireAuth, (req, res) => {
  db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(req.user.id);
  clearSessionCookie(res);
  audit({ actorUserId: req.user.id, action: 'USER_LOGOUT', entityType: 'USER', entityId: req.user.id, ip: req.ip });
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

export default router;
