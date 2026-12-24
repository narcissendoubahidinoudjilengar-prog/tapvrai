import crypto from 'node:crypto';
import { db, getSetting, audit, notifyUser } from '../db/database.js';
import { generateWithdrawalCode, hashOtp, normalizeIdentifier } from '../utils/otp.js';
import { canAccessAgency, isStaff, transferScopeSql } from '../utils/scopes.js';

const now = () => new Date().toISOString();

function publicRef() {
  const stamp = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  return `TRF-${stamp}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function getOpenRegister(agencyId) {
  return db.prepare(`SELECT * FROM cash_registers WHERE agency_id = ? AND status = 'OPEN' ORDER BY id DESC LIMIT 1`).get(agencyId);
}

function registerBalance(registerId) {
  const row = db.prepare(`SELECT cr.opening_balance + COALESCE(SUM(CASE WHEN cm.direction='IN' THEN cm.amount ELSE -cm.amount END),0) AS balance
    FROM cash_registers cr LEFT JOIN cash_movements cm ON cm.register_id = cr.id
    WHERE cr.id = ? GROUP BY cr.id`).get(registerId);
  return Number(row?.balance || 0);
}

function agencyBalance(agencyId) {
  const register = getOpenRegister(agencyId);
  return register ? registerBalance(register.id) : 0;
}

function calculateFee(amount) {
  const percent = Number(getSetting('fee_percent', '1.5'));
  const minFee = Number(getSetting('min_fee', '500'));
  const maxFee = Number(getSetting('max_fee', '10000'));
  const fee = Math.round((amount * percent) / 100);
  return Math.min(maxFee, Math.max(minFee, fee));
}

function normalizePayment({ paymentMethod = 'AGENCY_CASH', paymentReference = '' }) {
  const method = String(paymentMethod || 'AGENCY_CASH').toUpperCase();
  const allowed = ['AGENCY_CASH', 'AIRTEL_MONEY', 'MOOV_MONEY', 'BANK_CARD'];
  if (!allowed.includes(method)) throw Object.assign(new Error('Moyen de paiement invalide.'), { status: 400 });
  const reference = String(paymentReference || '').trim();
  if (method === 'AGENCY_CASH') return { paymentMethod: method, paymentReference: null };
  if (method === 'BANK_CARD') {
    const digits = reference.replace(/\D/g, '');
    if (digits.length < 12 || digits.length > 19) throw Object.assign(new Error('Numéro de carte invalide.'), { status: 400 });
    return { paymentMethod: method, paymentReference: `**** **** **** ${digits.slice(-4)}` };
  }
  const phone = normalizeIdentifier(reference);
  if (!phone.startsWith('+') || phone.length < 10) throw Object.assign(new Error('Numéro Mobile Money invalide.'), { status: 400 });
  return { paymentMethod: method, paymentReference: phone };
}

function serializeTransfer(row) {
  if (!row) return null;
  return {
    id: row.id,
    publicRef: row.public_ref,
    senderClient: row.sender_id ? { id: row.sender_id, fullName: row.sender_name, phone: row.sender_phone, kycStatus: row.sender_kyc } : null,
    receiverClient: row.receiver_id ? { id: row.receiver_id, fullName: row.receiver_name, phone: row.receiver_phone, kycStatus: row.receiver_kyc } : null,
    amount: row.amount,
    fee: row.fee,
    total: row.total,
    currency: row.currency,
    paymentMethod: row.payment_method || 'AGENCY_CASH',
    paymentReference: row.payment_reference || null,
    sendingAgency: row.sending_agency_id ? { id: row.sending_agency_id, code: row.sending_code, name: row.sending_name, city: row.sending_city } : null,
    payingAgency: row.paying_agency_id ? { id: row.paying_agency_id, code: row.paying_code, name: row.paying_name, city: row.paying_city } : null,
    status: row.status,
    withdrawalCodeAttempts: row.withdrawal_code_attempts,
    codeExpiresAt: row.code_expires_at,
    expiresAt: row.expires_at,
    paidAt: row.paid_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    events: row.events ? JSON.parse(row.events) : []
  };
}

const transferSelect = `
  SELECT t.*,
    sc.id AS sender_id, sc.full_name AS sender_name, sc.phone AS sender_phone, sc.email AS sender_email, sc.kyc_status AS sender_kyc,
    rc.id AS receiver_id, rc.full_name AS receiver_name, rc.phone AS receiver_phone, rc.email AS receiver_email, rc.kyc_status AS receiver_kyc,
    sa.code AS sending_code, sa.name AS sending_name, sa.city AS sending_city,
    pa.code AS paying_code, pa.name AS paying_name, pa.city AS paying_city,
    (SELECT json_group_array(json_object('id',e.id,'type',e.event_type,'from',e.from_status,'to',e.to_status,'actorId',e.actor_user_id,'details',e.details,'createdAt',e.created_at))
     FROM transfer_events e WHERE e.transfer_id = t.id ORDER BY e.created_at) AS events
  FROM transfers t
  JOIN clients sc ON sc.id = t.sender_client_id
  JOIN clients rc ON rc.id = t.receiver_client_id
  JOIN agencies sa ON sa.id = t.sending_agency_id
  JOIN agencies pa ON pa.id = t.paying_agency_id`;

export function listTransfers({ user, search = '', status = '', from = '', to = '', agencyId = '', limit = 100 }) {
  const scope = transferScopeSql(user, 't');
  const where = [scope.sql];
  const params = [...scope.params];
  if (search) {
    where.push('(t.public_ref LIKE ? OR sc.full_name LIKE ? OR rc.full_name LIKE ? OR sc.phone LIKE ? OR rc.phone LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like, like);
  }
  if (status) { where.push('t.status = ?'); params.push(status); }
  if (from) { where.push('t.created_at >= ?'); params.push(`${from}T00:00:00.000Z`); }
  if (to) { where.push('t.created_at <= ?'); params.push(`${to}T23:59:59.999Z`); }
  if (agencyId) { where.push('(t.sending_agency_id = ? OR t.paying_agency_id = ?)'); params.push(Number(agencyId), Number(agencyId)); }
  return db.prepare(`${transferSelect} WHERE ${where.join(' AND ')} ORDER BY t.created_at DESC LIMIT ?`).all(...params, Math.min(Number(limit) || 100, 500))
    .map(serializeTransfer);
}

export function getTransfer(publicRefOrId, user = null) {
  const row = db.prepare(`${transferSelect} WHERE t.public_ref = ? OR t.id = ?`).get(publicRefOrId, Number(publicRefOrId) || -1);
  if (!row) return null;
  if (user && !isStaff(user)) {
    const owns = [row.sender_phone, row.receiver_phone].includes(user.phone) || [row.sender_email, row.receiver_email].includes(user.email);
    if (!owns) return null;
  }
  return serializeTransfer(row);
}

function insertEvent(transferId, type, fromStatus, toStatus, actorUserId, details = null) {
  db.prepare(`INSERT INTO transfer_events(transfer_id,event_type,from_status,to_status,actor_user_id,details,created_at)
    VALUES (?,?,?,?,?,?,?)`).run(transferId, type, fromStatus, toStatus, actorUserId, details ? JSON.stringify(details) : null, now());
}

function insertAccounting(transferId, cashMovementId, type, debitAccount, creditAccount, amount) {
  db.prepare(`INSERT INTO accounting_entries(transfer_id,cash_movement_id,entry_type,debit_account,credit_account,amount,currency,created_at)
    VALUES (?,?,?,?,?,?,'XAF',?)`).run(transferId, cashMovementId, type, debitAccount, creditAccount, amount, now());
}

export function addCashMovement({ registerId, agencyId, transferId = null, type, direction, amount, reason, reference = null, counterpartyAgencyId = null, actorUserId, idempotencyKey = null }) {
  const result = db.prepare(`INSERT INTO cash_movements(register_id,agency_id,transfer_id,type,direction,amount,reason,reference,counterparty_agency_id,actor_user_id,idempotency_key,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(registerId, agencyId, transferId, type, direction, amount, reason, reference, counterpartyAgencyId, actorUserId, idempotencyKey, now());
  return Number(result.lastInsertRowid);
}

function clientForUser(user) {
  if (user.client_id) {
    const linked = db.prepare('SELECT * FROM clients WHERE id = ?').get(user.client_id);
    if (linked) return linked;
  }
  return db.prepare('SELECT * FROM clients WHERE phone = ? OR email = ?').get(user.phone || '', user.email || '');
}

export function createTransfer({ senderClientId, receiverClientId, receiverName, receiverPhone, amount, sendingAgencyId, payingAgencyId, idempotencyKey = null, paymentMethod, paymentReference }, user) {
  const customer = !isStaff(user);
  const existing = idempotencyKey ? db.prepare('SELECT * FROM transfers WHERE idempotency_key = ?').get(idempotencyKey) : null;
  if (existing) {
    const transfer = getTransfer(existing.public_ref, user);
    return { transfer, duplicate: true, withdrawalCode: null };
  }

  let sender;
  let receiver;
  if (customer) {
    sender = clientForUser(user);
    if (!sender) throw Object.assign(new Error('Profil client introuvable. Contactez une agence.'), { status: 400 });
    const beneficiaryPhone = String(receiverPhone || '').trim();
    if (!beneficiaryPhone.startsWith('+') || beneficiaryPhone.length < 10) {
      throw Object.assign(new Error('Numéro du bénéficiaire invalide (format international requis, ex. +235...).'), { status: 400 });
    }
    receiver = db.prepare('SELECT * FROM clients WHERE phone = ?').get(beneficiaryPhone);
    if (!receiver) {
      const beneficiaryName = String(receiverName || '').trim() || 'Bénéficiaire';
      const timestamp = now();
      const inserted = db.prepare(`INSERT INTO clients(full_name,phone,kyc_status,risk_level,status,created_by_user_id,created_at,updated_at)
        VALUES (?,?, 'UNVERIFIED','LOW','ACTIVE',?,?,?)`).run(beneficiaryName, beneficiaryPhone, user.id, timestamp, timestamp);
      receiver = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(inserted.lastInsertRowid));
    }
    senderClientId = sender.id;
    receiverClientId = receiver.id;
  } else {
    sender = db.prepare('SELECT * FROM clients WHERE id = ?').get(senderClientId);
    receiver = db.prepare('SELECT * FROM clients WHERE id = ?').get(receiverClientId);
  }
  const sendingAgency = db.prepare('SELECT * FROM agencies WHERE id = ?').get(sendingAgencyId);
  const payingAgency = db.prepare('SELECT * FROM agencies WHERE id = ?').get(payingAgencyId);
  if (!sender || !receiver || !sendingAgency || !payingAgency) throw Object.assign(new Error('Données introuvables.'), { status: 404 });
  if (sender.id === receiver.id) throw Object.assign(new Error('Expéditeur et bénéficiaire doivent être différents.'), { status: 400 });
  if (sender.status !== 'ACTIVE' || receiver.status !== 'ACTIVE') throw Object.assign(new Error('Un client est suspendu.'), { status: 400 });
  if (sender.kyc_status === 'REJECTED' || receiver.kyc_status === 'REJECTED') throw Object.assign(new Error('Un client a été rejeté lors de la vérification KYC.'), { status: 400 });
  if (sendingAgency.status !== 'ACTIVE' || payingAgency.status !== 'ACTIVE') throw Object.assign(new Error('Une agence est suspendue.'), { status: 400 });
  if (!customer && !canAccessAgency(user, sendingAgencyId)) throw Object.assign(new Error('Agence d’envoi hors de votre périmètre.'), { status: 403 });

  const numericAmount = Number(amount);
  const maxAmount = Number(getSetting('max_transfer_amount', '5000000'));
  if (!Number.isInteger(numericAmount) || numericAmount < 100 || numericAmount > maxAmount) {
    throw Object.assign(new Error(`Montant invalide. Minimum 100 XAF, maximum ${maxAmount} XAF.`), { status: 400 });
  }

  const fee = calculateFee(numericAmount);
  const total = numericAmount + fee;
  const payment = normalizePayment({ paymentMethod, paymentReference });
  const sendingRegister = getOpenRegister(sendingAgencyId);
  if (!sendingRegister) throw Object.assign(new Error('La caisse de l’agence d’envoi n’est pas ouverte.'), { status: 400 });
  if (registerBalance(sendingRegister.id) < total) throw Object.assign(new Error('Solde insuffisant dans la caisse d’envoi.'), { status: 400 });

  const timestamp = now();
  const validityHours = Number(getSetting('transfer_validity_hours', '72'));
  const expiresAt = new Date(Date.now() + validityHours * 3600_000).toISOString();
  const codeExpiresAt = expiresAt;
  const withdrawalCode = generateWithdrawalCode();
  const ref = publicRef();

  db.exec('BEGIN IMMEDIATE');
  try {
    let inserted;
    try {
      inserted = db.prepare(`INSERT INTO transfers(public_ref,idempotency_key,sender_client_id,receiver_client_id,amount,fee,total,currency,sending_agency_id,paying_agency_id,initiated_by_user_id,status,withdrawal_code_hash,withdrawal_code_attempts,code_expires_at,expires_at,payment_method,payment_reference,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,'XAF',?,?,?,?,?,0,?,?,?,?,?,?)`).run(
        ref, idempotencyKey, senderClientId, receiverClientId, numericAmount, fee, total,
        sendingAgencyId, payingAgencyId, user.id, 'AVAILABLE', hashOtp(withdrawalCode), codeExpiresAt, expiresAt,
        payment.paymentMethod, payment.paymentReference, timestamp, timestamp
      );
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE' && idempotencyKey) {
        db.exec('ROLLBACK');
        const existingTransfer = db.prepare('SELECT * FROM transfers WHERE idempotency_key = ?').get(idempotencyKey);
        return { transfer: getTransfer(existingTransfer.public_ref, user), duplicate: true, withdrawalCode: null };
      }
      throw error;
    }
    const transferId = Number(inserted.lastInsertRowid);
    const movementId = addCashMovement({
      registerId: sendingRegister.id, agencyId: sendingAgencyId, transferId, type: 'ENCAISSEMENT', direction: 'IN',
      amount: total, reason: `Encaissement transfert ${ref}`, reference: ref, actorUserId: user.id, idempotencyKey: idempotencyKey ? `${idempotencyKey}:cash-in` : null
    });
    insertAccounting(transferId, movementId, 'TRANSFER_COLLECTION', `AGENCE_${sendingAgencyId}_CAISSE`, 'TRANSFERTS_A_REGLEMENTER', total);
    insertEvent(transferId, 'TRANSFER_CREATED', null, 'AVAILABLE', user.id, { amount: numericAmount, fee, total, paymentMethod: payment.paymentMethod });
    db.exec('COMMIT');
    audit({ actorUserId: user.id, action: 'TRANSFER_CREATED', entityType: 'TRANSFER', entityId: transferId, details: { publicRef: ref, amount: numericAmount, fee, total, paymentMethod: payment.paymentMethod }, ip: null });
    const transfer = getTransfer(ref, user);
    return { transfer, duplicate: false, withdrawalCode };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function expireIfNeeded(row) {
  if (row.status === 'AVAILABLE' && new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare(`UPDATE transfers SET status='EXPIRED', updated_at=? WHERE id=?`).run(now(), row.id);
    insertEvent(row.id, 'TRANSFER_EXPIRED', 'AVAILABLE', 'EXPIRED', null, { reason: 'Délai de retrait dépassé' });
    return { ...row, status: 'EXPIRED' };
  }
  return row;
}

export function payTransfer({ publicRef, withdrawalCode, receiverClientId }, user, ip = null) {
  if (!['ADMIN', 'AGENCY_MANAGER', 'AGENT'].includes(user.role)) throw Object.assign(new Error('Permission insuffisante.'), { status: 403 });
  let row = db.prepare('SELECT * FROM transfers WHERE public_ref = ?').get(publicRef);
  if (!row) throw Object.assign(new Error('Transfert introuvable.'), { status: 404 });
  row = expireIfNeeded(row);

  if (row.status === 'PAID') {
    const transfer = getTransfer(row.public_ref, user);
    return { transfer, alreadyPaid: true };
  }
  if (!['AVAILABLE'].includes(row.status)) throw Object.assign(new Error(`Transfert ${row.status}.`), { status: 409 });
  if (user.role !== 'ADMIN' && Number(user.agency_id) !== Number(row.paying_agency_id)) {
    throw Object.assign(new Error('Vous ne pouvez payer qu’un transfert de votre agence.'), { status: 403 });
  }
  if (Number(receiverClientId) !== Number(row.receiver_client_id)) {
    throw Object.assign(new Error('Le bénéficiaire ne correspond pas au transfert.'), { status: 403 });
  }

  const receiver = db.prepare('SELECT * FROM clients WHERE id = ?').get(row.receiver_client_id);
  if (!receiver || receiver.status !== 'ACTIVE' || receiver.kyc_status === 'REJECTED') {
    throw Object.assign(new Error('Bénéficiaire non vérifié ou suspendu.'), { status: 400 });
  }

  const codeMatches = hashOtp(withdrawalCode) === row.withdrawal_code_hash;
  if (!codeMatches) {
    const attempts = Number(row.withdrawal_code_attempts) + 1;
    const maxAttempts = Number(getSetting('max_code_attempts', '5'));
    const blocked = attempts >= maxAttempts;
    db.prepare('UPDATE transfers SET withdrawal_code_attempts=?, status=?, updated_at=? WHERE id=?')
      .run(attempts, blocked ? 'BLOCKED' : row.status, now(), row.id);
    if (blocked) insertEvent(row.id, 'WITHDRAWAL_CODE_BLOCKED', row.status, 'BLOCKED', user.id, { attempts });
    audit({ actorUserId: user.id, action: 'TRANSFER_PAY_FAILED', entityType: 'TRANSFER', entityId: row.id, details: { reason: 'INVALID_CODE', attempts }, ip });
    throw Object.assign(new Error(blocked ? 'Code bloqué après trop de tentatives.' : 'Code de retrait incorrect.'), { status: blocked ? 423 : 401 });
  }

  const payingRegister = getOpenRegister(row.paying_agency_id);
  if (!payingRegister) throw Object.assign(new Error('La caisse de l’agence de paiement n’est pas ouverte.'), { status: 400 });
  if (registerBalance(payingRegister.id) < row.amount) throw Object.assign(new Error('Liquidité insuffisante pour payer ce transfert.'), { status: 400 });

  db.exec('BEGIN IMMEDIATE');
  try {
    const current = db.prepare('SELECT * FROM transfers WHERE id = ?').get(row.id);
    if (current.status !== 'AVAILABLE') {
      db.exec('ROLLBACK');
      return { transfer: getTransfer(current.public_ref, user), alreadyPaid: current.status === 'PAID' };
    }
    const timestamp = now();
    db.prepare(`UPDATE transfers SET status='PAID', paid_by_user_id=?, paid_at=?, withdrawal_code_attempts=withdrawal_code_attempts+1, updated_at=? WHERE id=?`)
      .run(user.id, timestamp, timestamp, row.id);
    const movementId = addCashMovement({
      registerId: payingRegister.id, agencyId: row.paying_agency_id, transferId: row.id, type: 'DECAISSEMENT', direction: 'OUT',
      amount: row.amount, reason: `Paiement transfert ${row.public_ref}`, reference: row.public_ref, counterpartyAgencyId: row.sending_agency_id,
      actorUserId: user.id, idempotencyKey: `pay:${row.public_ref}`
    });
    insertAccounting(row.id, movementId, 'TRANSFER_PAYOUT', 'TRANSFERTS_A_REGLEMENTER', `AGENCE_${row.paying_agency_id}_CAISSE`, row.amount);
    const commissionRate = Number(getSetting('agency_commission_percent', '50'));
    const commissionAmount = Math.round((row.fee * commissionRate) / 100);
    if (commissionAmount > 0) {
      db.prepare(`INSERT INTO commissions(transfer_id,agency_id,amount,rate_percent,created_at) VALUES (?,?,?,?,?)`)
        .run(row.id, row.sending_agency_id, commissionAmount, commissionRate, timestamp);
    }
    insertEvent(row.id, 'TRANSFER_PAID', 'AVAILABLE', 'PAID', user.id, { receiverClientId: row.receiver_client_id, amount: row.amount });
    notifyUser({ userId: row.initiated_by_user_id, type: 'TRANSFER_PAID', title: 'Transfert payé', message: `Le transfert ${row.public_ref} a été payé.`, relatedType: 'TRANSFER', relatedId: row.public_ref });
    db.exec('COMMIT');
    audit({ actorUserId: user.id, action: 'TRANSFER_PAID', entityType: 'TRANSFER', entityId: row.id, details: { publicRef: row.public_ref, amount: row.amount }, ip });
    checkLowCash(row.paying_agency_id, user.id);
    return { transfer: getTransfer(row.public_ref, user), alreadyPaid: false };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function cancelOrRefundTransfer(publicRef, user, ip = null) {
  if (!['ADMIN', 'AGENCY_MANAGER'].includes(user.role)) throw Object.assign(new Error('Permission insuffisante.'), { status: 403 });
  const row = db.prepare('SELECT * FROM transfers WHERE public_ref = ?').get(publicRef);
  if (!row) throw Object.assign(new Error('Transfert introuvable.'), { status: 404 });
  if (user.role === 'AGENCY_MANAGER' && !canAccessAgency(user, row.sending_agency_id) && !canAccessAgency(user, row.paying_agency_id)) {
    throw Object.assign(new Error('Transfert hors de votre agence.'), { status: 403 });
  }
  if (row.status !== 'AVAILABLE') throw Object.assign(new Error(`Impossible d’annuler un transfert ${row.status}.`), { status: 409 });

  const register = getOpenRegister(row.sending_agency_id);
  if (!register) throw Object.assign(new Error('La caisse d’envoi n’est pas ouverte.'), { status: 400 });
  if (registerBalance(register.id) < row.total) throw Object.assign(new Error('Solde insuffisant pour rembourser ce transfert.'), { status: 400 });

  db.exec('BEGIN IMMEDIATE');
  try {
    const current = db.prepare('SELECT * FROM transfers WHERE id = ?').get(row.id);
    if (current.status !== 'AVAILABLE') {
      db.exec('ROLLBACK');
      throw Object.assign(new Error(`Impossible d’annuler un transfert ${current.status}.`), { status: 409 });
    }
    const timestamp = now();
    db.prepare(`UPDATE transfers SET status='REFUNDED', cancelled_at=?, cancelled_by_user_id=?, updated_at=? WHERE id=?`)
      .run(timestamp, user.id, timestamp, row.id);
    const movementId = addCashMovement({
      registerId: register.id, agencyId: row.sending_agency_id, transferId: row.id, type: 'REMBOURSEMENT', direction: 'OUT',
      amount: row.total, reason: `Remboursement transfert ${row.public_ref}`, reference: row.public_ref, actorUserId: user.id,
      idempotencyKey: `refund:${row.public_ref}`
    });
    insertAccounting(row.id, movementId, 'TRANSFER_REFUND', 'TRANSFERTS_A_REGLEMENTER', `AGENCE_${row.sending_agency_id}_CAISSE`, row.total);
    insertEvent(row.id, 'TRANSFER_REFUNDED', 'AVAILABLE', 'REFUNDED', user.id, { amount: row.total });
    notifyUser({ userId: row.initiated_by_user_id, type: 'TRANSFER_REFUNDED', title: 'Transfert remboursé', message: `Le transfert ${row.public_ref} a été remboursé.`, relatedType: 'TRANSFER', relatedId: row.public_ref });
    db.exec('COMMIT');
    audit({ actorUserId: user.id, action: 'TRANSFER_REFUNDED', entityType: 'TRANSFER', entityId: row.id, details: { publicRef: row.public_ref, amount: row.total }, ip });
    return { transfer: getTransfer(row.public_ref, user) };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function checkLowCash(agencyId, actorUserId) {
  const agency = db.prepare('SELECT * FROM agencies WHERE id = ?').get(agencyId);
  const register = getOpenRegister(agencyId);
  if (!agency || !register) return;
  const balance = registerBalance(register.id);
  if (balance <= Number(agency.cash_alert_threshold)) {
    const managers = db.prepare(`SELECT id FROM users WHERE agency_id = ? AND role IN ('AGENCY_MANAGER','ADMIN') AND status='ACTIVE'`).all(agencyId);
    for (const manager of managers) {
      notifyUser({ userId: manager.id, type: 'LOW_CASH', title: 'Alerte liquidité', message: `La caisse de ${agency.name} est sous le seuil (${balance} XAF).`, relatedType: 'AGENCY', relatedId: agency.id });
    }
  }
}

export { agencyBalance, getOpenRegister, registerBalance };
