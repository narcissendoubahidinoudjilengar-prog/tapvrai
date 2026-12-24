import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { listTransfers, getTransfer, createTransfer, payTransfer, cancelOrRefundTransfer } from '../services/transferService.js';
import { getSetting } from '../db/database.js';
import { audit } from '../db/database.js';

const router = Router();
router.use(requireAuth);

const createSchema = z.object({
  senderClientId: z.number().int().positive().optional(),
  receiverClientId: z.number().int().positive().optional(),
  receiverName: z.string().max(160).optional().or(z.literal('')),
  receiverPhone: z.string().max(30).optional().or(z.literal('')),
  amount: z.number().int().positive(),
  sendingAgencyId: z.number().int().positive(),
  payingAgencyId: z.number().int().positive(),
  paymentMethod: z.enum(['AGENCY_CASH', 'AIRTEL_MONEY', 'MOOV_MONEY', 'BANK_CARD']).optional(),
  paymentReference: z.string().max(120).optional().or(z.literal(''))
});

const paySchema = z.object({
  withdrawalCode: z.string().regex(/^\d{6,10}$/),
  receiverClientId: z.number().int().positive()
});

function handleError(res, error) {
  if (error instanceof z.ZodError) return res.status(400).json({ error: 'Données invalides.', details: error.flatten() });
  return res.status(error.status || 500).json({ error: error.message || 'Erreur interne.' });
}

router.get('/fee-preview', (req, res) => {
  const amount = Number(req.query.amount || 0);
  if (!Number.isInteger(amount) || amount < 0) return res.status(400).json({ error: 'Montant invalide.' });
  const percent = Number(getSetting('fee_percent', '1.5'));
  const minFee = Number(getSetting('min_fee', '500'));
  const maxFee = Number(getSetting('max_fee', '10000'));
  const fee = Math.min(maxFee, Math.max(minFee, Math.round((amount * percent) / 100)));
  res.json({ amount, fee, total: amount + fee, currency: 'XAF' });
});

router.get('/', (req, res) => {
  const transfers = listTransfers({
    user: req.user,
    search: req.query.search,
    status: req.query.status,
    from: req.query.from,
    to: req.query.to,
    agencyId: req.query.agencyId,
    limit: req.query.limit
  });
  res.json({ transfers });
});

router.get('/:ref', (req, res) => {
  const transfer = getTransfer(req.params.ref, req.user);
  if (!transfer) return res.status(404).json({ error: 'Transfert introuvable.' });
  res.json({ transfer });
});

router.post('/', (req, res, next) => {
  try {
    const data = createSchema.parse(req.body);
    const idempotencyKey = req.get('idempotency-key') || req.body?.idempotencyKey || null;
    const result = createTransfer({ ...data, idempotencyKey }, req.user);
    audit({ actorUserId: req.user.id, action: result.duplicate ? 'TRANSFER_DUPLICATE' : 'TRANSFER_CREATED', entityType: 'TRANSFER', entityId: result.transfer?.id, ip: req.ip });
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (error) {
    handleError(res, error);
  }
});

router.post('/:ref/pay', requireRoles('ADMIN', 'AGENCY_MANAGER', 'AGENT'), (req, res) => {
  try {
    const data = paySchema.parse(req.body);
    const result = payTransfer({ publicRef: req.params.ref, ...data }, req.user, req.ip);
    res.json(result);
  } catch (error) {
    handleError(res, error);
  }
});

router.post('/:ref/cancel', requireRoles('ADMIN', 'AGENCY_MANAGER'), (req, res) => {
  try {
    const result = cancelOrRefundTransfer(req.params.ref, req.user, req.ip);
    res.json(result);
  } catch (error) {
    handleError(res, error);
  }
});

export default router;
