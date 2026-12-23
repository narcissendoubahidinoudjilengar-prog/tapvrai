import { Router } from 'express';
import { z } from 'zod';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { db, audit } from '../db/database.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { isStaff } from '../utils/scopes.js';

const router = Router();
router.use(requireAuth);

const uploadDir = path.resolve(process.cwd(), 'uploads', 'clients');
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(16).slice(2)}${path.extname(file.originalname).toLowerCase()}`)
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.pdf', '.jpg', '.jpeg', '.png'];
    cb(null, allowed.includes(path.extname(file.originalname).toLowerCase()));
  }
});

const clientSchema = z.object({
  fullName: z.string().min(2).max(160),
  phone: z.string().min(8).max(30),
  email: z.string().email().max(254).optional().or(z.literal('')),
  nationalId: z.string().max(80).optional().or(z.literal('')),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  address: z.string().max(300).optional().or(z.literal('')),
  provinceId: z.number().int().positive().optional().nullable(),
  riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  notes: z.string().max(1000).optional().or(z.literal(''))
});

function serializeClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    fullName: row.full_name,
    phone: row.phone,
    email: row.email,
    nationalId: row.national_id,
    birthDate: row.birth_date,
    address: row.address,
    provinceId: row.province_id,
    provinceName: row.province_name,
    kycStatus: row.kyc_status,
    riskLevel: row.risk_level,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    documents: row.documents ? JSON.parse(row.documents) : []
  };
}

const baseSelect = `
  SELECT c.*, p.name AS province_name,
    (SELECT json_group_array(json_object('id',d.id,'type',d.document_type,'name',d.original_name,'mime',d.mime_type,'size',d.size_bytes,'createdAt',d.created_at))
     FROM client_documents d WHERE d.client_id = c.id) AS documents
  FROM clients c LEFT JOIN provinces p ON p.id = c.province_id`;

router.get('/', (req, res) => {
  const search = String(req.query.search || '').trim();
  const status = String(req.query.status || '').trim();
  const kyc = String(req.query.kycStatus || '').trim();
  const params = [];
  let where = '1=1';
  if (search) {
    where += ' AND (c.full_name LIKE ? OR c.phone LIKE ? OR c.email LIKE ? OR c.national_id LIKE ?)';
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }
  if (status) { where += ' AND c.status = ?'; params.push(status); }
  if (kyc) { where += ' AND c.kyc_status = ?'; params.push(kyc); }
  if (!isStaff(req.user)) {
    where += ' AND (c.phone = ? OR c.email = ?)';
    params.push(req.user.phone || '', req.user.email || '');
  }
  const rows = db.prepare(`${baseSelect} WHERE ${where} ORDER BY c.created_at DESC LIMIT 200`).all(...params);
  res.json({ clients: rows.map(serializeClient) });
});

router.get('/:id', (req, res) => {
  const row = db.prepare(`${baseSelect} WHERE c.id = ?`).get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Client introuvable.' });
  if (!isStaff(req.user) && row.phone !== req.user.phone && row.email !== req.user.email) {
    return res.status(403).json({ error: 'Accès refusé.' });
  }
  res.json({ client: serializeClient(row) });
});

router.post('/', requireRoles('ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER', 'AGENT'), (req, res) => {
  try {
    const data = clientSchema.parse(req.body);
    const result = db.prepare(`INSERT INTO clients(full_name,phone,email,national_id,birth_date,address,province_id,kyc_status,risk_level,status,created_by_user_id,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,'UNVERIFIED',?,'ACTIVE',?,?,?)`).run(
      data.fullName, data.phone, data.email || null, data.nationalId || null, data.birthDate || null,
      data.address || null, data.provinceId || null, data.riskLevel || 'LOW', req.user.id,
      new Date().toISOString(), new Date().toISOString()
    );
    audit({ actorUserId: req.user.id, action: 'CLIENT_CREATED', entityType: 'CLIENT', entityId: result.lastInsertRowid, ip: req.ip });
    const created = db.prepare(`${baseSelect} WHERE c.id = ?`).get(Number(result.lastInsertRowid));
    res.status(201).json({ client: serializeClient(created) });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'Ce téléphone est déjà utilisé par un client.' });
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors de la création du client.' });
  }
});

router.patch('/:id', requireRoles('ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER', 'AGENT'), (req, res) => {
  try {
    const data = clientSchema.partial().parse(req.body);
    const fields = [];
    const params = [];
    const map = {
      fullName: 'full_name', phone: 'phone', email: 'email', nationalId: 'national_id', birthDate: 'birth_date',
      address: 'address', provinceId: 'province_id', riskLevel: 'risk_level', status: 'status'
    };
    for (const [key, column] of Object.entries(map)) {
      if (data[key] !== undefined) { fields.push(`${column} = ?`); params.push(data[key] === '' ? null : data[key]); }
    }
    if (!fields.length) return res.status(400).json({ error: 'Aucune modification fournie.' });
    fields.push('updated_at = ?');
    params.push(new Date().toISOString(), Number(req.params.id));
    db.prepare(`UPDATE clients SET ${fields.join(', ')} WHERE id = ?`).run(...params);
    audit({ actorUserId: req.user.id, action: 'CLIENT_UPDATED', entityType: 'CLIENT', entityId: req.params.id, ip: req.ip });
    res.json({ client: serializeClient(db.prepare(`${baseSelect} WHERE c.id = ?`).get(Number(req.params.id))) });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'Ce téléphone est déjà utilisé par un client.' });
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
    res.status(500).json({ error: 'Erreur lors de la mise à jour.' });
  }
});

router.post('/:id/kyc', requireRoles('ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER'), (req, res) => {
  const schema = z.object({ kycStatus: z.enum(['UNVERIFIED', 'VERIFIED', 'REJECTED']), riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional() });
  const data = schema.parse(req.body);
  db.prepare('UPDATE clients SET kyc_status = ?, risk_level = COALESCE(?, risk_level), updated_at = ? WHERE id = ?')
    .run(data.kycStatus, data.riskLevel || null, new Date().toISOString(), Number(req.params.id));
  audit({ actorUserId: req.user.id, action: 'CLIENT_KYC_UPDATED', entityType: 'CLIENT', entityId: req.params.id, details: data, ip: req.ip });
  res.json({ ok: true });
});

router.post('/:id/documents', requireRoles('ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER', 'AGENT'), upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Fichier manquant ou format non autorisé.' });
  const documentType = String(req.body.documentType || 'JUSTIFICATIF').slice(0, 60);
  const result = db.prepare(`INSERT INTO client_documents(client_id,document_type,original_name,stored_name,mime_type,size_bytes,uploaded_by_user_id,created_at)
    VALUES (?,?,?,?,?,?,?,?)`).run(
    Number(req.params.id), documentType, req.file.originalname, req.file.filename, req.file.mimetype, req.file.size, req.user.id, new Date().toISOString()
  );
  audit({ actorUserId: req.user.id, action: 'CLIENT_DOCUMENT_UPLOADED', entityType: 'CLIENT', entityId: req.params.id, ip: req.ip });
  res.status(201).json({ document: { id: Number(result.lastInsertRowid), name: req.file.originalname } });
});

router.get('/documents/:documentId/download', requireAuth, (req, res) => {
  const doc = db.prepare(`SELECT d.*, c.phone AS client_phone, c.email AS client_email FROM client_documents d JOIN clients c ON c.id = d.client_id WHERE d.id = ?`).get(Number(req.params.documentId));
  if (!doc) return res.status(404).json({ error: 'Document introuvable.' });
  if (!isStaff(req.user) && doc.client_phone !== req.user.phone && doc.client_email !== req.user.email) {
    return res.status(403).json({ error: 'Accès refusé.' });
  }
  const filePath = path.join(uploadDir, doc.stored_name);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Fichier absent.' });
  res.download(filePath, doc.original_name);
});

export default router;
