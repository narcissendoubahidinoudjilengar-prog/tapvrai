import { Router } from 'express';
import { z } from 'zod';
import { db, audit } from '../db/database.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { agencyScopeSql, canAccessAgency } from '../utils/scopes.js';
import { getOpenRegister, registerBalance, addCashMovement } from '../services/transferService.js';
import { notifyUser } from '../db/database.js';

const router = Router();
router.use(requireAuth);

const openSchema = z.object({
  agencyId: z.number().int().positive(),
  openingBalance: z.number().int().min(0),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().max(500).optional().or(z.literal(''))
});

const closeSchema = z.object({
  countedBalance: z.number().int().min(0),
  notes: z.string().max(500).optional().or(z.literal(''))
});

const movementSchema = z.object({
  registerId: z.number().int().positive(),
  direction: z.enum(['IN', 'OUT']),
  amount: z.number().int().positive(),
  reason: z.string().min(3).max(300),
  reference: z.string().max(100).optional().or(z.literal('')),
  idempotencyKey: z.string().max(120).optional().or(z.literal(''))
});

const internalSchema = z.object({
  fromAgencyId: z.number().int().positive(),
  toAgencyId: z.number().int().positive(),
  amount: z.number().int().positive(),
  reason: z.string().min(3).max(300),
  idempotencyKey: z.string().max(120).optional().or(z.literal(''))
});

const now = () => new Date().toISOString();

function serializeRegister(row) {
  if (!row) return null;
  return {
    id: row.id,
    agencyId: row.agency_id,
    businessDate: row.business_date,
    status: row.status,
    openingBalance: row.opening_balance,
    closingBalance: row.closing_balance,
    countedBalance: row.counted_balance,
    balance: registerBalance(row.id),
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    notes: row.notes
  };
}

function canManageAgency(user, agencyId) {
  if (user.role === 'ADMIN') return true;
  if (user.role === 'AGENCY_MANAGER') return Number(user.agency_id) === Number(agencyId);
  return false;
}

router.get('/summary', (req, res) => {
  const scope = agencyScopeSql(req.user, 'a');
  const rows = db.prepare(`
    SELECT a.id, a.code, a.name, a.city, a.province_id, a.cash_alert_threshold, p.name AS province_name,
      cr.id AS register_id, cr.status AS register_status, cr.opening_balance
    FROM agencies a
    LEFT JOIN provinces p ON p.id = a.province_id
    LEFT JOIN cash_registers cr ON cr.agency_id = a.id AND cr.status = 'OPEN'
    WHERE ${scope.sql}
    ORDER BY a.name`).all(...scope.params);
  const summary = rows.map((row) => {
    const balance = row.register_id ? registerBalance(row.register_id) : 0;
    return {
      agencyId: row.id, code: row.code, name: row.name, city: row.city, provinceName: row.province_name,
      registerId: row.register_id || null, registerStatus: row.register_status || 'CLOSED', openingBalance: row.opening_balance || 0,
      balance, threshold: row.cash_alert_threshold, lowCash: balance <= Number(row.cash_alert_threshold)
    };
  });
  res.json({ summary });
});

router.get('/registers', (req, res) => {
  const scope = agencyScopeSql(req.user, 'a');
  const agencyId = req.query.agencyId ? Number(req.query.agencyId) : null;
  let where = `EXISTS (SELECT 1 FROM agencies a WHERE a.id = cr.agency_id AND (${scope.sql}))`;
  const params = [...scope.params];
  if (agencyId) { where += ' AND cr.agency_id = ?'; params.push(agencyId); }
  const rows = db.prepare(`SELECT cr.*, a.name AS agency_name, a.code AS agency_code FROM cash_registers cr JOIN agencies a ON a.id = cr.agency_id WHERE ${where} ORDER BY cr.opened_at DESC LIMIT 200`).all(...params);
  res.json({ registers: rows.map((row) => ({ ...serializeRegister(row), agencyName: row.agency_name, agencyCode: row.agency_code })) });
});

router.post('/registers/open', requireRoles('ADMIN', 'AGENCY_MANAGER'), (req, res) => {
  try {
    const data = openSchema.parse(req.body);
    if (!canManageAgency(req.user, data.agencyId)) return res.status(403).json({ error: 'Agence hors de votre périmètre.' });
    const existing = getOpenRegister(data.agencyId);
    if (existing) return res.status(409).json({ error: 'Une caisse est déjà ouverte pour cette agence.' });
    const businessDate = data.businessDate || now().slice(0, 10);
    const result = db.prepare(`INSERT INTO cash_registers(agency_id,business_date,status,opening_balance,opened_by_user_id,opened_at,created_at,notes)
      VALUES (?,?,'OPEN',?,?,?,?,?)`).run(data.agencyId, businessDate, data.openingBalance, req.user.id, now(), now(), data.notes || null);
    audit({ actorUserId: req.user.id, action: 'CASH_REGISTER_OPENED', entityType: 'CASH_REGISTER', entityId: Number(result.lastInsertRowid), details: { agencyId: data.agencyId, openingBalance: data.openingBalance }, ip: req.ip });
    const row = db.prepare('SELECT * FROM cash_registers WHERE id = ?').get(Number(result.lastInsertRowid));
    res.status(201).json({ register: serializeRegister(row) });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors de l’ouverture de caisse.' });
  }
});

router.post('/registers/:id/close', requireRoles('ADMIN', 'AGENCY_MANAGER'), (req, res) => {
  try {
    const data = closeSchema.parse(req.body);
    const register = db.prepare('SELECT * FROM cash_registers WHERE id = ?').get(Number(req.params.id));
    if (!register) return res.status(404).json({ error: 'Caisse introuvable.' });
    if (!canManageAgency(req.user, register.agency_id)) return res.status(403).json({ error: 'Accès refusé.' });
    if (register.status !== 'OPEN') return res.status(409).json({ error: 'La caisse est déjà clôturée.' });
    const systemBalance = registerBalance(register.id);
    const variance = data.countedBalance - systemBalance;
    db.prepare(`UPDATE cash_registers SET status='CLOSED', closing_balance=?, counted_balance=?, closed_by_user_id=?, closed_at=?, notes=COALESCE(?,notes) WHERE id=?`)
      .run(systemBalance, data.countedBalance, req.user.id, now(), data.notes || null, register.id);
    audit({ actorUserId: req.user.id, action: 'CASH_REGISTER_CLOSED', entityType: 'CASH_REGISTER', entityId: register.id, details: { systemBalance, countedBalance: data.countedBalance, variance }, ip: req.ip });
    if (variance !== 0) {
      notifyUser({ userId: req.user.id, type: 'CASH_VARIANCE', title: 'Écart de caisse', message: `Écart détecté à la clôture : ${variance} XAF.`, relatedType: 'CASH_REGISTER', relatedId: register.id });
    }
    res.json({ register: serializeRegister(db.prepare('SELECT * FROM cash_registers WHERE id = ?').get(register.id)), variance });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors de la clôture.' });
  }
});

router.get('/registers/:id/movements', (req, res) => {
  const register = db.prepare('SELECT * FROM cash_registers WHERE id = ?').get(Number(req.params.id));
  if (!register) return res.status(404).json({ error: 'Caisse introuvable.' });
  if (req.user.role !== 'ADMIN' && req.user.role !== 'AGENCY_MANAGER' && req.user.role !== 'AGENT') return res.status(403).json({ error: 'Accès refusé.' });
  if (req.user.role !== 'ADMIN' && Number(req.user.agency_id) !== Number(register.agency_id) && req.user.role !== 'PROVINCE_MANAGER') {
    return res.status(403).json({ error: 'Accès refusé.' });
  }
  const rows = db.prepare(`SELECT cm.*, u.full_name AS actor_name, a.name AS agency_name FROM cash_movements cm
    LEFT JOIN users u ON u.id = cm.actor_user_id LEFT JOIN agencies a ON a.id = cm.agency_id
    WHERE cm.register_id = ? ORDER BY cm.created_at DESC LIMIT 300`).all(register.id);
  res.json({ movements: rows });
});

router.post('/movements', requireRoles('ADMIN', 'AGENCY_MANAGER'), (req, res) => {
  try {
    const data = movementSchema.parse(req.body);
    const register = db.prepare('SELECT * FROM cash_registers WHERE id = ?').get(data.registerId);
    if (!register) return res.status(404).json({ error: 'Caisse introuvable.' });
    if (!canManageAgency(req.user, register.agency_id)) return res.status(403).json({ error: 'Accès refusé.' });
    if (register.status !== 'OPEN') return res.status(409).json({ error: 'La caisse est clôturée.' });
    const balance = registerBalance(register.id);
    if (data.direction === 'OUT' && balance < data.amount) return res.status(400).json({ error: 'Solde insuffisant.' });
    const existing = data.idempotencyKey ? db.prepare('SELECT * FROM cash_movements WHERE idempotency_key = ?').get(data.idempotencyKey) : null;
    if (existing) return res.json({ movement: existing, duplicate: true });
    const movementId = addCashMovement({
      registerId: register.id, agencyId: register.agency_id, type: data.direction === 'IN' ? 'ENTREE_MANUELLE' : 'SORTIE_MANUELLE',
      direction: data.direction, amount: data.amount, reason: data.reason, reference: data.reference || null,
      actorUserId: req.user.id, idempotencyKey: data.idempotencyKey || null
    });
    audit({ actorUserId: req.user.id, action: 'CASH_MOVEMENT_CREATED', entityType: 'CASH_MOVEMENT', entityId: movementId, details: data, ip: req.ip });
    res.status(201).json({ movement: db.prepare('SELECT * FROM cash_movements WHERE id = ?').get(movementId) });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors de l’opération de caisse.' });
  }
});

router.post('/internal-transfers', requireRoles('ADMIN', 'AGENCY_MANAGER'), (req, res) => {
  try {
    const data = internalSchema.parse(req.body);
    if (data.fromAgencyId === data.toAgencyId) return res.status(400).json({ error: 'Les agences doivent être différentes.' });
    if (!canManageAgency(req.user, data.fromAgencyId) || (req.user.role === 'AGENCY_MANAGER' && !canManageAgency(req.user, data.toAgencyId))) {
      return res.status(403).json({ error: 'Agence hors de votre périmètre.' });
    }
    const existing = data.idempotencyKey ? db.prepare(`SELECT * FROM cash_movements WHERE idempotency_key = ?`).get(`${data.idempotencyKey}:out`) : null;
    if (existing) return res.json({ duplicate: true, movement: existing });
    const fromRegister = getOpenRegister(data.fromAgencyId);
    const toRegister = getOpenRegister(data.toAgencyId);
    if (!fromRegister || !toRegister) return res.status(400).json({ error: 'Les deux caisses doivent être ouvertes.' });
    if (registerBalance(fromRegister.id) < data.amount) return res.status(400).json({ error: 'Solde insuffisant à l’agence source.' });
    const reference = `TRF-CAISSE-${Date.now()}`;
    db.exec('BEGIN IMMEDIATE');
    try {
      const outId = addCashMovement({ registerId: fromRegister.id, agencyId: data.fromAgencyId, type: 'TRANSFERT_INTERNE_SORTANT', direction: 'OUT', amount: data.amount, reason: data.reason, reference, counterpartyAgencyId: data.toAgencyId, actorUserId: req.user.id, idempotencyKey: data.idempotencyKey ? `${data.idempotencyKey}:out` : null });
      const inId = addCashMovement({ registerId: toRegister.id, agencyId: data.toAgencyId, type: 'TRANSFERT_INTERNE_ENTRANT', direction: 'IN', amount: data.amount, reason: data.reason, reference, counterpartyAgencyId: data.fromAgencyId, actorUserId: req.user.id, idempotencyKey: data.idempotencyKey ? `${data.idempotencyKey}:in` : null });
      db.exec('COMMIT');
      audit({ actorUserId: req.user.id, action: 'CASH_INTERNAL_TRANSFER', entityType: 'CASH_MOVEMENT', entityId: outId, details: { ...data, inId }, ip: req.ip });
      res.status(201).json({ outMovementId: outId, inMovementId: inId, reference });
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors du transfert interne.' });
  }
});

export default router;
