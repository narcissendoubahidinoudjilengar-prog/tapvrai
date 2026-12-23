import { Router } from 'express';
import { z } from 'zod';
import { db, audit, setSetting, getSetting } from '../db/database.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { normalizeIdentifier, channelForIdentifier } from '../utils/otp.js';
import { agencyScopeSql } from '../utils/scopes.js';

function ageFromBirthDate(birthDate) {
  const birth = new Date(`${birthDate}T00:00:00.000Z`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - birth.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}

const router = Router();
router.use(requireAuth);

const userSchema = z.object({
  fullName: z.string().min(2).max(160),
  identifier: z.string().min(3).max(254),
  role: z.enum(['ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER', 'AGENT', 'CUSTOMER']),
  agencyId: z.number().int().positive().nullable().optional(),
  provinceId: z.number().int().positive().nullable().optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  adultConfirmed: z.literal(true)
});

const patchUserSchema = userSchema.partial().omit({ identifier: true });

const settingSchema = z.object({
  feePercent: z.number().min(0).max(20).optional(),
  minFee: z.number().int().min(0).optional(),
  maxFee: z.number().int().min(0).optional(),
  transferValidityHours: z.number().int().min(1).max(720).optional(),
  maxCodeAttempts: z.number().int().min(1).max(20).optional(),
  agencyCommissionPercent: z.number().min(0).max(100).optional(),
  maxTransferAmount: z.number().int().min(100).optional(),
  defaultCashAlertThreshold: z.number().int().min(0).optional()
});

function serializeUser(row) {
  if (!row) return null;
  return {
    id: row.id, fullName: row.full_name, identifier: row.identifier, email: row.email, phone: row.phone,
    role: row.role, agencyId: row.agency_id, agencyName: row.agency_name, provinceId: row.province_id,
    provinceName: row.province_name, clientId: row.client_id, status: row.status, kycStatus: row.kyc_status,
    lastLoginAt: row.last_login_at, createdAt: row.created_at
  };
}

const userSelect = `SELECT u.*, a.name AS agency_name, p.name AS province_name
  FROM users u LEFT JOIN agencies a ON a.id=u.agency_id LEFT JOIN provinces p ON p.id=u.province_id`;

router.get('/users', (req, res) => {
  let where = '1=1';
  const params = [];
  if (req.user.role === 'PROVINCE_MANAGER') { where += ' AND (u.province_id = ? OR u.agency_id IN (SELECT id FROM agencies WHERE province_id = ?))'; params.push(req.user.province_id, req.user.province_id); }
  if (req.user.role === 'AGENCY_MANAGER' || req.user.role === 'AGENT') { where += ' AND u.agency_id = ?'; params.push(req.user.agency_id); }
  if (req.user.role === 'CUSTOMER') { where += ' AND u.id = ?'; params.push(req.user.id); }
  const rows = db.prepare(`${userSelect} WHERE ${where} ORDER BY u.created_at DESC LIMIT 500`).all(...params);
  res.json({ users: rows.map(serializeUser) });
});

router.post('/users', requireRoles('ADMIN', 'PROVINCE_MANAGER'), (req, res) => {
  try {
    const data = userSchema.parse(req.body);
    if (req.user.role === 'PROVINCE_MANAGER' && (data.role === 'ADMIN' || data.provinceId !== req.user.province_id)) {
      return res.status(403).json({ error: 'Vous ne pouvez créer un utilisateur que dans votre province.' });
    }
    if (['AGENCY_MANAGER', 'AGENT'].includes(data.role) && !data.agencyId) return res.status(400).json({ error: 'Une agence est requise pour ce rôle.' });
    const age = ageFromBirthDate(data.birthDate);
    if (age === null || age < 18) return res.status(400).json({ error: 'L’utilisateur doit avoir au moins 18 ans.' });
    const identifier = normalizeIdentifier(data.identifier);
    const channel = channelForIdentifier(identifier);
    const timestamp = new Date().toISOString();
    const result = db.prepare(`INSERT INTO users(full_name,identifier,email,phone,role,agency_id,province_id,status,kyc_status,birth_date,adult_confirmed_at,rules_accepted_at,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?, 'VERIFIED',?,?,?, ?,?)`).run(
      data.fullName, identifier, channel === 'email' ? identifier : null, channel === 'phone' ? identifier : null,
      data.role, data.agencyId || null, data.provinceId || null, data.status || 'ACTIVE', data.birthDate, timestamp, timestamp, timestamp, timestamp
    );
    audit({ actorUserId: req.user.id, action: 'USER_CREATED', entityType: 'USER', entityId: Number(result.lastInsertRowid), details: { role: data.role }, ip: req.ip });
    res.status(201).json({ user: serializeUser(db.prepare(`${userSelect} WHERE u.id = ?`).get(Number(result.lastInsertRowid))) });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'Cet identifiant est déjà utilisé.' });
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors de la création de l’utilisateur.' });
  }
});

router.patch('/users/:id', requireRoles('ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER'), (req, res) => {
  try {
    const data = patchUserSchema.parse(req.body);
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
    if (!target) return res.status(404).json({ error: 'Utilisateur introuvable.' });
    if (req.user.role === 'AGENCY_MANAGER' && target.agency_id !== req.user.agency_id) return res.status(403).json({ error: 'Accès refusé.' });
    if (req.user.role === 'PROVINCE_MANAGER' && target.role === 'ADMIN') return res.status(403).json({ error: 'Action non autorisée.' });
    if (req.user.role !== 'ADMIN' && data.role === 'ADMIN') return res.status(403).json({ error: 'Action non autorisée.' });
    const map = { fullName:'full_name', role:'role', agencyId:'agency_id', provinceId:'province_id', status:'status' };
    const fields = []; const params = [];
    for (const [key, column] of Object.entries(map)) {
      if (data[key] !== undefined) { fields.push(`${column} = ?`); params.push(data[key]); }
    }
    if (!fields.length) return res.status(400).json({ error: 'Aucune modification fournie.' });
    fields.push('updated_at = ?'); params.push(new Date().toISOString(), target.id);
    if (data.status === 'SUSPENDED' || data.role) db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(target.id);
    db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...params);
    audit({ actorUserId: req.user.id, action: 'USER_UPDATED', entityType: 'USER', entityId: target.id, details: data, ip: req.ip });
    res.json({ user: serializeUser(db.prepare(`${userSelect} WHERE u.id = ?`).get(target.id)) });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors de la mise à jour.' });
  }
});

router.get('/settings', requireRoles('ADMIN'), (_req, res) => {
  res.json({ settings: {
    feePercent: Number(getSetting('fee_percent', '1.5')),
    minFee: Number(getSetting('min_fee', '500')),
    maxFee: Number(getSetting('max_fee', '10000')),
    transferValidityHours: Number(getSetting('transfer_validity_hours', '72')),
    maxCodeAttempts: Number(getSetting('max_code_attempts', '5')),
    agencyCommissionPercent: Number(getSetting('agency_commission_percent', '50')),
    maxTransferAmount: Number(getSetting('max_transfer_amount', '5000000')),
    defaultCashAlertThreshold: Number(getSetting('default_cash_alert_threshold', '100000'))
  }});
});

router.patch('/settings', requireRoles('ADMIN'), (req, res) => {
  try {
    const data = settingSchema.parse(req.body);
    const map = { feePercent:'fee_percent', minFee:'min_fee', maxFee:'max_fee', transferValidityHours:'transfer_validity_hours', maxCodeAttempts:'max_code_attempts', agencyCommissionPercent:'agency_commission_percent', maxTransferAmount:'max_transfer_amount', defaultCashAlertThreshold:'default_cash_alert_threshold' };
    for (const [key, setting] of Object.entries(map)) if (data[key] !== undefined) setSetting(setting, data[key]);
    audit({ actorUserId: req.user.id, action: 'SETTINGS_UPDATED', entityType: 'SETTINGS', details: data, ip: req.ip });
    res.json({ ok: true });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors de la mise à jour des paramètres.' });
  }
});

router.get('/audit', requireRoles('ADMIN'), (req, res) => {
  const entityType = req.query.entityType ? String(req.query.entityType) : null;
  const entityId = req.query.entityId ? String(req.query.entityId) : null;
  let where = '1=1'; const params = [];
  if (entityType) { where += ' AND entity_type = ?'; params.push(entityType); }
  if (entityId) { where += ' AND entity_id = ?'; params.push(entityId); }
  const rows = db.prepare(`SELECT l.*, u.full_name AS actor_name FROM audit_logs l LEFT JOIN users u ON u.id=l.actor_user_id
    WHERE ${where} ORDER BY l.created_at DESC LIMIT 500`).all(...params);
  res.json({ logs: rows.map((row) => ({ ...row, details: row.details ? JSON.parse(row.details) : null })) });
});

export default router;
