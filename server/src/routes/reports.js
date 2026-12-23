import { Router } from 'express';
import { db } from '../db/database.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { transferScopeSql, agencyScopeSql, cashAgencyScopeSql } from '../utils/scopes.js';

const router = Router();
router.use(requireAuth);

function dateRange(req) {
  const from = req.query.from || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const to = req.query.to || new Date().toISOString().slice(0, 10);
  return { from: `${from}T00:00:00.000Z`, to: `${to}T23:59:59.999Z` };
}

router.get('/dashboard', (req, res) => {
  const scope = transferScopeSql(req.user, 't');
  const cashScope = agencyScopeSql(req.user, 'a');
  const totals = db.prepare(`SELECT COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN t.status='PAID' THEN t.amount ELSE 0 END),0) AS paid_amount,
      COALESCE(SUM(CASE WHEN t.status='AVAILABLE' THEN t.total ELSE 0 END),0) AS available_amount,
      COALESCE(SUM(t.fee),0) AS fees
    FROM transfers t WHERE ${scope.sql}`).get(...scope.params);
  const today = new Date().toISOString().slice(0, 10);
  const todayPaid = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(t.amount),0) AS amount FROM transfers t
    WHERE t.status='PAID' AND t.paid_at >= ? AND ${scope.sql}`).get(`${today}T00:00:00.000Z`, ...scope.params);
  const agencies = db.prepare(`SELECT a.id, a.name, a.code, a.cash_alert_threshold, p.name AS province_name,
      cr.id AS register_id, cr.opening_balance
    FROM agencies a LEFT JOIN provinces p ON p.id=a.province_id
    LEFT JOIN cash_registers cr ON cr.agency_id=a.id AND cr.status='OPEN'
    WHERE ${cashScope.sql} ORDER BY a.name`).all(...cashScope.params).map((row) => {
    let balance = 0;
    if (row.register_id) {
      balance = db.prepare(`SELECT cr.opening_balance + COALESCE(SUM(CASE WHEN cm.direction='IN' THEN cm.amount ELSE -cm.amount END),0) AS balance
        FROM cash_registers cr LEFT JOIN cash_movements cm ON cm.register_id=cr.id WHERE cr.id=? GROUP BY cr.id`).get(row.register_id)?.balance || 0;
    }
    return { id: row.id, name: row.name, code: row.code, provinceName: row.province_name, balance, threshold: row.cash_alert_threshold, lowCash: balance <= Number(row.cash_alert_threshold), registerOpen: Boolean(row.register_id) };
  });
  const pendingNotifications = db.prepare(`SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND status != 'READ'`).get(req.user.id)?.count || 0;
  res.json({
    totals: { ...totals, todayCount: todayPaid.count, todayAmount: todayPaid.amount },
    agencies,
    pendingNotifications,
    generatedAt: new Date().toISOString()
  });
});

router.get('/transfers', requireRoles('ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER', 'AGENT'), (req, res) => {
  const { from, to } = dateRange(req);
  const scope = transferScopeSql(req.user, 't');
  const params = [from, to, ...scope.params];
  let where = `t.created_at BETWEEN ? AND ? AND ${scope.sql}`;
  if (req.query.status) { where += ' AND t.status = ?'; params.push(req.query.status); }
  if (req.query.agencyId) { where += ' AND (t.sending_agency_id = ? OR t.paying_agency_id = ?)'; params.push(Number(req.query.agencyId), Number(req.query.agencyId)); }
  const rows = db.prepare(`SELECT t.public_ref,t.status,t.amount,t.fee,t.total,t.currency,t.created_at,t.paid_at,t.payment_method,t.payment_reference,
      sc.full_name AS sender, rc.full_name AS receiver, sa.name AS sending_agency, pa.name AS paying_agency, u.full_name AS agent
    FROM transfers t JOIN clients sc ON sc.id=t.sender_client_id JOIN clients rc ON rc.id=t.receiver_client_id
    JOIN agencies sa ON sa.id=t.sending_agency_id JOIN agencies pa ON pa.id=t.paying_agency_id
    JOIN users u ON u.id=t.initiated_by_user_id
    WHERE ${where} ORDER BY t.created_at DESC LIMIT 1000`).all(...params);
  res.json({ transfers: rows });
});

router.get('/cash', requireRoles('ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER', 'AGENT'), (req, res) => {
  const { from, to } = dateRange(req);
  const scope = cashAgencyScopeSql(req.user, 'cr');
  const rows = db.prepare(`SELECT cr.agency_id, a.name AS agency, a.code, cm.type, cm.direction, SUM(cm.amount) AS amount, COUNT(*) AS count
    FROM cash_movements cm JOIN cash_registers cr ON cr.id=cm.register_id JOIN agencies a ON a.id=cr.agency_id
    WHERE cm.created_at BETWEEN ? AND ? AND ${scope.sql}
    GROUP BY cr.agency_id, cm.type, cm.direction ORDER BY a.name, cm.type`).all(from, to, ...scope.params);
  const balances = db.prepare(`SELECT a.id AS agency_id, a.name AS agency, a.code,
      COALESCE(cr.opening_balance,0) + COALESCE((SELECT SUM(CASE WHEN cm.direction='IN' THEN cm.amount ELSE -cm.amount END) FROM cash_movements cm WHERE cm.register_id=cr.id),0) AS balance,
      cr.status AS register_status
    FROM agencies a LEFT JOIN cash_registers cr ON cr.agency_id=a.id AND cr.status='OPEN'
    WHERE ${agencyScopeSql(req.user, 'a').sql}`).all(...agencyScopeSql(req.user, 'a').params);
  res.json({ movements: rows, balances });
});

router.get('/commissions', requireRoles('ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER'), (req, res) => {
  const { from, to } = dateRange(req);
  const scope = agencyScopeSql(req.user, 'a');
  const rows = db.prepare(`SELECT c.id,c.transfer_id,t.public_ref,c.agency_id,a.name AS agency,c.amount,c.rate_percent,c.created_at
    FROM commissions c JOIN transfers t ON t.id=c.transfer_id JOIN agencies a ON a.id=c.agency_id
    WHERE c.created_at BETWEEN ? AND ? AND ${scope.sql} ORDER BY c.created_at DESC`).all(from, to, ...scope.params);
  res.json({ commissions: rows });
});

router.get('/export/transfers.csv', requireRoles('ADMIN', 'PROVINCE_MANAGER', 'AGENCY_MANAGER', 'AGENT'), (req, res) => {
  const { from, to } = dateRange(req);
  const scope = transferScopeSql(req.user, 't');
  const rows = db.prepare(`SELECT t.public_ref,t.status,t.amount,t.fee,t.total,t.created_at,t.paid_at,t.payment_method,t.payment_reference,
      sc.full_name AS sender, rc.full_name AS receiver, sa.name AS sending_agency, pa.name AS paying_agency
    FROM transfers t JOIN clients sc ON sc.id=t.sender_client_id JOIN clients rc ON rc.id=t.receiver_client_id
    JOIN agencies sa ON sa.id=t.sending_agency_id JOIN agencies pa ON pa.id=t.paying_agency_id
    WHERE t.created_at BETWEEN ? AND ? AND ${scope.sql} ORDER BY t.created_at DESC`).all(from, to, ...scope.params);
  const escape = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const csv = ['reference;statut;montant;frais;total;expediteur;beneficiaire;agence_envoi;agence_paiement;paiement;reference_paiement;cree_le;paie_le',
    ...rows.map((r) => [r.public_ref,r.status,r.amount,r.fee,r.total,r.sender,r.receiver,r.sending_agency,r.paying_agency,r.payment_method,r.payment_reference,r.created_at,r.paid_at].map(escape).join(';'))
  ].join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="transferts-${from.slice(0,10)}_${to.slice(0,10)}.csv"`);
  res.send('﻿' + csv);
});

export default router;
