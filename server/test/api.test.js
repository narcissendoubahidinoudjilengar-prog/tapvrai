import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverEntry = path.resolve(__dirname, '..', 'src', 'index.js');
const port = 4100 + Math.floor(Math.random() * 500);
const baseUrl = `http://127.0.0.1:${port}`;
let server;
let dbPath;

async function request(route, { method = 'GET', body, cookie, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}/api/v1${route}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data, cookie: setCookie ? setCookie.split(';')[0] : null };
}

async function otpLogin(identifier) {
  const requested = await request('/auth/request-code', { method: 'POST', body: { identifier, purpose: 'LOGIN' } });
  assert.equal(requested.status, 200);
  assert.ok(requested.data.devCode);
  const verified = await request('/auth/verify', { method: 'POST', body: { identifier, purpose: 'LOGIN', code: requested.data.devCode } });
  assert.equal(verified.status, 200);
  assert.ok(verified.cookie);
  return verified.cookie;
}

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transfert-test-'));
  dbPath = path.join(dir, 'test.db');
  server = spawn(process.execPath, [serverEntry], {
    env: { ...process.env, DATABASE_PATH: dbPath, PORT: String(port), NODE_ENV: 'development', AUTH_DEV_CODES: 'true' },
    stdio: 'ignore'
  });
  for (let i = 0; i < 50; i++) {
    try {
      const health = await fetch(`${baseUrl}/api/health`);
      if (health.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Le serveur de test ne démarre pas.');
});

test.after(async () => {
  if (server) {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
  }
  if (dbPath) fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
});

test('parcours complet : OTP, transfert, paiement unique et liquidité', async () => {
  const adminCookie = await otpLogin('admin@transfert.td');
  const clients = await request('/clients', { cookie: adminCookie });
  assert.equal(clients.status, 200);
  const sender = clients.data.clients.find((c) => c.fullName.includes('Expéditeur'));
  const receiver = clients.data.clients.find((c) => c.fullName.includes('Bénéficiaire'));
  assert.ok(sender && receiver);

  const created = await request('/transfers', {
    method: 'POST',
    cookie: adminCookie,
    headers: { 'Idempotency-Key': 'integration-transfer-1' },
    body: { senderClientId: sender.id, receiverClientId: receiver.id, amount: 50000, sendingAgencyId: 1, payingAgencyId: 2, paymentMethod: 'AIRTEL_MONEY', paymentReference: '+235660000009' }
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.transfer.status, 'AVAILABLE');
  assert.equal(created.data.transfer.paymentMethod, 'AIRTEL_MONEY');
  assert.match(created.data.withdrawalCode, /^\d{8}$/);

  const duplicate = await request('/transfers', {
    method: 'POST',
    cookie: adminCookie,
    headers: { 'Idempotency-Key': 'integration-transfer-1' },
    body: { senderClientId: sender.id, receiverClientId: receiver.id, amount: 50000, sendingAgencyId: 1, payingAgencyId: 2 }
  });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.data.duplicate, true);

  const agentCookie = await otpLogin('agent.mou@transfert.td');
  const wrongPay = await request(`/transfers/${created.data.transfer.publicRef}/pay`, {
    method: 'POST', cookie: agentCookie,
    body: { withdrawalCode: '00000000', receiverClientId: receiver.id }
  });
  assert.equal(wrongPay.status, 401);

  const paid = await request(`/transfers/${created.data.transfer.publicRef}/pay`, {
    method: 'POST', cookie: agentCookie,
    body: { withdrawalCode: created.data.withdrawalCode, receiverClientId: receiver.id }
  });
  assert.equal(paid.status, 200);
  assert.equal(paid.data.transfer.status, 'PAID');

  const secondPay = await request(`/transfers/${created.data.transfer.publicRef}/pay`, {
    method: 'POST', cookie: agentCookie,
    body: { withdrawalCode: created.data.withdrawalCode, receiverClientId: receiver.id }
  });
  assert.equal(secondPay.status, 200);
  assert.equal(secondPay.data.alreadyPaid, true);

  const cash = await request('/cash/summary', { cookie: agentCookie });
  const moundou = cash.data.summary.find((a) => a.agencyId === 2);
  assert.equal(moundou.balance, 9950000);
});

test('inscription client par OTP téléphone ou email', async () => {
  const identifier = `client.${Date.now()}@exemple.td`;
  const requested = await request('/auth/request-code', { method: 'POST', body: { identifier, purpose: 'REGISTER' } });
  assert.equal(requested.status, 200);
  const verified = await request('/auth/verify', { method: 'POST', body: { identifier, purpose: 'REGISTER', code: requested.data.devCode, fullName: 'Client Majeur', birthDate: '1995-05-20', acceptedRules: true } });
  assert.equal(verified.status, 200);
  assert.equal(verified.data.user.role, 'CUSTOMER');

  const minor = `mineur.${Date.now()}@exemple.td`;
  const minorRequest = await request('/auth/request-code', { method: 'POST', body: { identifier: minor, purpose: 'REGISTER' } });
  const minorVerify = await request('/auth/verify', { method: 'POST', body: { identifier: minor, purpose: 'REGISTER', code: minorRequest.data.devCode, fullName: 'Mineur', birthDate: '2015-01-01', acceptedRules: true } });
  assert.equal(minorVerify.status, 400);
});
