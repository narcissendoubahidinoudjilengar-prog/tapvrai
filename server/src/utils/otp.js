import crypto from 'node:crypto';

const secret = process.env.OTP_PEPPER || process.env.JWT_SECRET || 'otp-development-pepper';

export function hashOtp(code) {
  return crypto.createHash('sha256').update(`${code}:${secret}`).digest('hex');
}

export function generateOtpCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

export function generateWithdrawalCode() {
  return String(crypto.randomInt(0, 100000000)).padStart(8, '0');
}

export function safeEqualHash(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function normalizeIdentifier(identifier) {
  const value = String(identifier || '').trim();
  if (!value) return '';
  if (value.includes('@')) return value.toLowerCase();
  const digits = value.replace(/[^\d+]/g, '');
  if (digits.startsWith('00235')) return `+235${digits.slice(5)}`;
  if (digits.startsWith('235') && digits.length > 3) return `+${digits}`;
  if (digits.startsWith('+')) return `+${digits.slice(1).replace(/\D/g, '')}`;
  if (/^\d{8,15}$/.test(digits)) return `+${digits}`;
  return digits;
}

export function channelForIdentifier(identifier) {
  return String(identifier || '').includes('@') ? 'email' : 'phone';
}

export function maskIdentifier(identifier, channel) {
  const value = String(identifier || '');
  if (channel === 'email') {
    const [name, domain] = value.split('@');
    return `${name.slice(0, 2)}***@${domain || ''}`;
  }
  if (value.length <= 6) return '***';
  return `${value.slice(0, 4)}****${value.slice(-3)}`;
}
