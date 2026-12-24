import { Router } from 'express';
import { z } from 'zod';
import { db, audit } from '../db/database.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { agencyScopeSql, isStaff } from '../utils/scopes.js';

const router = Router();
router.use(requireAuth);

const agencySchema = z.object({
  code: z.string().min(2).max(30).regex(/^[A-Z0-9-]+$/),
  name: z.string().min(2).max(160),
  provinceId: z.number().int().positive(),
  city: z.string().min(2).max(120),
  address: z.string().max(300).optional().or(z.literal('')),
  phone: z.string().max(40).optional().or(z.literal('')),
  email: z.string().email().max(254).optional().or(z.literal('')),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  cashAlertThreshold: z.number().int().min(0).optional(),
  managerUserId: z.number().int().positive().nullable().optional()
});

const agencySelect = `SELECT a.*, p.name AS province_name, u.full_name AS manager_name,
  (SELECT opening_balance + COALESCE(SUM(CASE WHEN cm.direction='IN' THEN cm.amount ELSE -cm.amount END),0)
   FROM cash_movements cm JOIN cash_registers cr ON cr.id = cm.register_id
   WHERE cr.agency_id = a.id AND cr.status = 'OPEN') AS cash_balance
  FROM agencies a
  LEFT JOIN provinces p ON p.id = a.province_id
  LEFT JOIN users u ON u.id = a.manager_user_id`;

function serialize(row) {
  if (!row) return null;
  return {
    id: row.id, code: row.code, name: row.name, provinceId: row.province_id, provinceName: row.province_name,
    city: row.city, address: row.address, phone: row.phone, email: row.email, status: row.status,
    managerUserId: row.manager_user_id, managerName: row.manager_name,
    cashAlertThreshold: row.cash_alert_threshold, cashBalance: row.cash_balance ?? 0,
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

router.get('/provinces', (_req, res) => {
  res.json({ provinces: db.prepare('SELECT * FROM provinces ORDER BY name').all() });
});

router.get('/', (req, res) => {
  const allActive = req.query.all === 'true' && isStaff(req.user);
  const scope = (allActive || !isStaff(req.user)) ? { sql: "a.status = 'ACTIVE'", params: [] } : agencyScopeSql(req.user, 'a');
  const search = String(req.query.search || '').trim();
  let where = scope.sql;
  const params = [...scope.params];
  if (search) {
    where += ' AND (a.name LIKE ? OR a.code LIKE ? OR a.city LIKE ? OR p.name LIKE ?)';
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }
  const rows = db.prepare(`${agencySelect} WHERE ${where} ORDER BY a.name`).all(...params);
  res.json({ agencies: rows.map(serialize) });
});

router.get('/:id', (req, res) => {
  const row = db.prepare(`${agencySelect} WHERE a.id = ?`).get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Agence introuvable.' });
  const allowed = req.user.role === 'ADMIN'
    || (['AGENCY_MANAGER', 'AGENT'].includes(req.user.role) && row.id === req.user.agency_id)
    || (req.user.role === 'PROVINCE_MANAGER' && row.province_id === req.user.province_id);
  if (!allowed) return res.status(403).json({ error: 'Accès refusé.' });
  res.json({ agency: serialize(row) });
});

router.post('/', requireRoles('ADMIN', 'PROVINCE_MANAGER'), (req, res) => {
  try {
    const data = agencySchema.parse(req.body);
    if (req.user.role === 'PROVINCE_MANAGER' && data.provinceId !== req.user.province_id) {
      return res.status(403).json({ error: 'Vous ne pouvez créer une agence que dans votre province.' });
    }
    const timestamp = new Date().toISOString();
    const result = db.prepare(`INSERT INTO agencies(code,name,province_id,city,address,phone,email,status,manager_user_id,cash_alert_threshold,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      data.code, data.name, data.provinceId, data.city, data.address || null, data.phone || null, data.email || null,
      data.status || 'ACTIVE', data.managerUserId || null, data.cashAlertThreshold ?? 100000, timestamp, timestamp
    );
    audit({ actorUserId: req.user.id, action: 'AGENCY_CREATED', entityType: 'AGENCY', entityId: result.lastInsertRowid, ip: req.ip });
    res.status(201).json({ agency: serialize(db.prepare(`${agencySelect} WHERE a.id = ?`).get(Number(result.lastInsertRowid))) });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'Ce code agence existe déjà.' });
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors de la création de l’agence.' });
  }
});

router.patch('/:id', requireRoles('ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER'), (req, res) => {
  try {
    const data = agencySchema.partial().parse(req.body);
    const existing = db.prepare('SELECT * FROM agencies WHERE id = ?').get(Number(req.params.id));
    if (!existing) return res.status(404).json({ error: 'Agence introuvable.' });
    if (req.user.role === 'PROVINCE_MANAGER' && existing.province_id !== req.user.province_id) return res.status(403).json({ error: 'Accès refusé.' });
    if (req.user.role === 'AGENCY_MANAGER' && existing.id !== req.user.agency_id) return res.status(403).json({ error: 'Accès refusé.' });
    const map = { code:'code', name:'name', provinceId:'province_id', city:'city', address:'address', phone:'phone', email:'email', status:'status', managerUserId:'manager_user_id', cashAlertThreshold:'cash_alert_threshold' };
    const fields = [];
    const params = [];
    for (const [key, column] of Object.entries(map)) {
      if (data[key] !== undefined) { fields.push(`${column} = ?`); params.push(data[key] === '' ? null : data[key]); }
    }
    if (!fields.length) return res.status(400).json({ error: 'Aucune modification fournie.' });
    fields.push('updated_at = ?'); params.push(new Date().toISOString(), Number(req.params.id));
    db.prepare(`UPDATE agencies SET ${fields.join(', ')} WHERE id = ?`).run(...params);
    audit({ actorUserId: req.user.id, action: 'AGENCY_UPDATED', entityType: 'AGENCY', entityId: req.params.id, ip: req.ip });
    res.json({ agency: serialize(db.prepare(`${agencySelect} WHERE a.id = ?`).get(Number(req.params.id))) });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'Ce code agence existe déjà.' });
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors de la mise à jour.' });
  }
});

export default router;
