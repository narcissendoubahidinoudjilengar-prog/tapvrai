import { db } from '../db/database.js';
import { generateOtpCode, hashOtp, maskIdentifier, channelForIdentifier } from '../utils/otp.js';

const OTP_TTL_MINUTES = Number(process.env.OTP_TTL_MINUTES || 10);

function deliverOtp({ channel, identifier, code, purpose }) {
  const webhook = process.env.OTP_WEBHOOK_URL;
  if (webhook) {
    return fetch(webhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel, to: identifier, code, purpose, expiresInMinutes: OTP_TTL_MINUTES }),
      signal: AbortSignal.timeout(8000)
    }).then((response) => {
      if (!response.ok) throw new Error(`OTP provider returned ${response.status}`);
      return { provider: 'webhook', delivered: true };
    });
  }
  if (process.env.NODE_ENV !== 'production' || process.env.OTP_DEV_FALLBACK === 'true') {
    console.log(`[OTP ${purpose}] ${channel} ${maskIdentifier(identifier, channel)} : ${code}`);
    return Promise.resolve({ provider: 'console', delivered: true });
  }
  throw new Error('Aucun fournisseur OTP configuré. Définissez OTP_WEBHOOK_URL.');
}

export async function requestOtp({ identifier, purpose, ip = null }) {
  const channel = channelForIdentifier(identifier);
  const code = generateOtpCode();
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60_000).toISOString();

  db.prepare(`UPDATE otp_codes SET consumed_at = ? WHERE identifier = ? AND purpose = ? AND consumed_at IS NULL`)
    .run(new Date().toISOString(), identifier, purpose);

  db.prepare(`INSERT INTO otp_codes(identifier,channel,purpose,code_hash,expires_at,ip_address,created_at)
    VALUES (?,?,?,?,?,?,?)`)
    .run(identifier, channel, purpose, hashOtp(code), expiresAt, ip, new Date().toISOString());

  const delivery = await deliverOtp({ channel, identifier, code, purpose });
  return {
    sent: true,
    channel,
    expiresInMinutes: OTP_TTL_MINUTES,
    provider: delivery.provider,
    devCode: process.env.AUTH_DEV_CODES === 'true' ? code : undefined
  };
}

export function consumeOtp({ identifier, purpose, code }) {
  const row = db.prepare(`SELECT * FROM otp_codes
    WHERE identifier = ? AND purpose = ? AND consumed_at IS NULL
    ORDER BY id DESC LIMIT 1`).get(identifier, purpose);
  if (!row) return { ok: false, reason: 'NOT_FOUND' };
  if (new Date(row.expires_at).getTime() < Date.now()) return { ok: false, reason: 'EXPIRED' };
  if (Number(row.attempts) >= 5) return { ok: false, reason: 'TOO_MANY_ATTEMPTS' };
  if (hashOtp(code) !== row.code_hash) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return { ok: false, reason: 'INVALID' };
  }
  db.prepare('UPDATE otp_codes SET consumed_at = ?, attempts = attempts + 1 WHERE id = ?')
    .run(new Date().toISOString(), row.id);
  return { ok: true, row };
}
