import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const dbPath = process.env.DATABASE_PATH || path.resolve(process.cwd(), 'data', 'transfert.db');
mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

const now = () => new Date().toISOString();

export function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provinces (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS agencies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      province_id INTEGER NOT NULL REFERENCES provinces(id),
      city TEXT NOT NULL,
      address TEXT,
      phone TEXT,
      email TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
      manager_user_id INTEGER,
      cash_alert_threshold INTEGER NOT NULL DEFAULT 100000,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      identifier TEXT NOT NULL UNIQUE,
      email TEXT UNIQUE,
      phone TEXT UNIQUE,
      role TEXT NOT NULL DEFAULT 'CUSTOMER' CHECK (role IN ('ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT','CUSTOMER')),
      agency_id INTEGER REFERENCES agencies(id),
      province_id INTEGER REFERENCES provinces(id),
      client_id INTEGER,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
      kyc_status TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (kyc_status IN ('UNVERIFIED','VERIFIED','REJECTED')),
      token_version INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      identifier TEXT NOT NULL,
      channel TEXT NOT NULL CHECK (channel IN ('phone','email')),
      purpose TEXT NOT NULL CHECK (purpose IN ('REGISTER','LOGIN')),
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      consumed_at TEXT,
      created_at TEXT NOT NULL,
      ip_address TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_otp_identifier ON otp_codes(identifier, purpose, consumed_at);

    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL UNIQUE,
      email TEXT,
      national_id TEXT,
      birth_date TEXT,
      address TEXT,
      province_id INTEGER REFERENCES provinces(id),
      kyc_status TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (kyc_status IN ('UNVERIFIED','VERIFIED','REJECTED')),
      risk_level TEXT NOT NULL DEFAULT 'LOW' CHECK (risk_level IN ('LOW','MEDIUM','HIGH')),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS client_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      document_type TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      uploaded_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cash_registers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agency_id INTEGER NOT NULL REFERENCES agencies(id),
      business_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
      opening_balance INTEGER NOT NULL CHECK (opening_balance >= 0),
      closing_balance INTEGER,
      counted_balance INTEGER,
      opened_by_user_id INTEGER NOT NULL REFERENCES users(id),
      closed_by_user_id INTEGER REFERENCES users(id),
      opened_at TEXT NOT NULL,
      closed_at TEXT,
      created_at TEXT NOT NULL,
      notes TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_register_per_agency ON cash_registers(agency_id) WHERE status = 'OPEN';

    CREATE TABLE IF NOT EXISTS cash_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      register_id INTEGER NOT NULL REFERENCES cash_registers(id),
      agency_id INTEGER NOT NULL REFERENCES agencies(id),
      transfer_id INTEGER REFERENCES transfers(id),
      type TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('IN','OUT')),
      amount INTEGER NOT NULL CHECK (amount > 0),
      reason TEXT NOT NULL,
      reference TEXT,
      counterparty_agency_id INTEGER REFERENCES agencies(id),
      actor_user_id INTEGER NOT NULL REFERENCES users(id),
      idempotency_key TEXT UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cash_movements_register ON cash_movements(register_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_cash_movements_agency ON cash_movements(agency_id, created_at);

    CREATE TABLE IF NOT EXISTS transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      public_ref TEXT NOT NULL UNIQUE,
      idempotency_key TEXT UNIQUE,
      sender_client_id INTEGER NOT NULL REFERENCES clients(id),
      receiver_client_id INTEGER NOT NULL REFERENCES clients(id),
      amount INTEGER NOT NULL CHECK (amount > 0),
      fee INTEGER NOT NULL CHECK (fee >= 0),
      total INTEGER NOT NULL CHECK (total > 0),
      currency TEXT NOT NULL DEFAULT 'XAF',
      sending_agency_id INTEGER NOT NULL REFERENCES agencies(id),
      paying_agency_id INTEGER NOT NULL REFERENCES agencies(id),
      initiated_by_user_id INTEGER NOT NULL REFERENCES users(id),
      paid_by_user_id INTEGER REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('DRAFT','PENDING_VALIDATION','AVAILABLE','PAID','CANCELLED','EXPIRED','BLOCKED','REFUNDED')),
      withdrawal_code_hash TEXT,
      withdrawal_code_attempts INTEGER NOT NULL DEFAULT 0,
      code_expires_at TEXT,
      expires_at TEXT NOT NULL,
      paid_at TEXT,
      cancelled_at TEXT,
      cancelled_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_transfers_status ON transfers(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_transfers_sender ON transfers(sender_client_id);
    CREATE INDEX IF NOT EXISTS idx_transfers_receiver ON transfers(receiver_client_id);
    CREATE INDEX IF NOT EXISTS idx_transfers_agencies ON transfers(sending_agency_id, paying_agency_id);

    CREATE TABLE IF NOT EXISTS transfer_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_id INTEGER NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      actor_user_id INTEGER REFERENCES users(id),
      details TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_transfer_events_transfer ON transfer_events(transfer_id, created_at);

    CREATE TABLE IF NOT EXISTS accounting_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_id INTEGER REFERENCES transfers(id),
      cash_movement_id INTEGER REFERENCES cash_movements(id),
      entry_type TEXT NOT NULL,
      debit_account TEXT NOT NULL,
      credit_account TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0),
      currency TEXT NOT NULL DEFAULT 'XAF',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS commissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_id INTEGER NOT NULL UNIQUE REFERENCES transfers(id),
      agency_id INTEGER NOT NULL REFERENCES agencies(id),
      amount INTEGER NOT NULL,
      rate_percent REAL NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      channel TEXT NOT NULL DEFAULT 'IN_APP' CHECK (channel IN ('IN_APP','SMS','EMAIL')),
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SENT' CHECK (status IN ('PENDING','SENT','FAILED','READ')),
      related_type TEXT,
      related_id TEXT,
      created_at TEXT NOT NULL,
      read_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_user_id, created_at);
  `);

  ensureColumn('users', 'birth_date', 'birth_date TEXT');
  ensureColumn('users', 'adult_confirmed_at', 'adult_confirmed_at TEXT');
  ensureColumn('users', 'rules_accepted_at', 'rules_accepted_at TEXT');
  ensureColumn('transfers', 'payment_method', 'payment_method TEXT');
  ensureColumn('transfers', 'payment_reference', 'payment_reference TEXT');

  seed();
}

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  }
}

function seed() {
  const provinces = [
    ['N\'Djaména', 'NDJ'], ['Barh El Gazel', 'BEG'], ['Batha', 'BTH'], ['Borkou', 'BOR'], ['Chari-Baguirmi', 'CBG'],
    ['Ennedi-Est', 'EES'], ['Ennedi-Ouest', 'EEO'], ['Guéra', 'GUE'], ['Hadjer-Lamis', 'HJL'],
    ['Kanem', 'KAN'], ['Lac', 'LAC'], ['Logone-Occidental', 'LOG'], ['Logone-Oriental', 'LOGE'],
    ['Mandoul', 'MAN'], ['Mayo-Dallah', 'MAYD'], ['Mayo-Kebbi-Est', 'MKE'], ['Mayo-Kebbi-Ouest', 'MKO'],
    ['Moyen-Chari', 'MOC'], ['Ouaddaï', 'OUA'], ['Salamat', 'SAL'], ['Sila', 'SIL'],
    ['Tandjilé', 'TAN'], ['Tibesti', 'TIB'], ['Wadi-Fira', 'WAF']
  ];
  const insertProvince = db.prepare('INSERT OR IGNORE INTO provinces(name, code) VALUES (?, ?)');
  for (const [name, code] of provinces) insertProvince.run(name, code);

  const settings = {
    fee_percent: '1.5',
    min_fee: '500',
    max_fee: '10000',
    transfer_validity_hours: '72',
    max_code_attempts: '5',
    agency_commission_percent: '50',
    default_cash_alert_threshold: '100000',
    max_transfer_amount: '5000000'
  };
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(settings)) insertSetting.run(key, value);

  const provinceId = (name) => db.prepare('SELECT id FROM provinces WHERE name = ?').get(name)?.id;
  const ndj = provinceId('N\'Djaména');
  const log = provinceId('Logone-Occidental');
  const oua = provinceId('Ouaddaï');

  const insertAgency = db.prepare(`INSERT OR IGNORE INTO agencies(code,name,province_id,city,address,phone,email,status,cash_alert_threshold,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const timestamp = now();
  insertAgency.run('AG-NDJ-01', 'Agence centrale N\'Djaména', ndj, 'N\'Djaména', 'Avenue Charles de Gaulle', '+235 66 20 30 40', 'ndj@transfert.td', 'ACTIVE', 500000, timestamp, timestamp);
  insertAgency.run('AG-MOU-01', 'Agence Moundou', log, 'Moundou', 'Quartier Dembé', '+235 66 20 30 41', 'moundou@transfert.td', 'ACTIVE', 500000, timestamp, timestamp);
  insertAgency.run('AG-ABE-01', 'Agence Abéché', oua, 'Abéché', 'Centre-ville', '+235 66 20 30 42', 'abeche@transfert.td', 'ACTIVE', 500000, timestamp, timestamp);
  insertAgency.run('AG-NDJ-02', 'Express Kingui', ndj, 'N\'Djaména', 'Quartier Kingui', '+235 66 20 30 43', 'kingui@transfert.td', 'ACTIVE', 500000, timestamp, timestamp);
  insertAgency.run('AG-NDJ-03', 'STTL', ndj, 'N\'Djaména', 'Quartier Kamadjar', '+235 66 20 30 44', 'sttl@transfert.td', 'ACTIVE', 500000, timestamp, timestamp);
  insertAgency.run('AG-NDJ-04', 'Abou Salam', ndj, 'N\'Djaména', 'Quartier Ardep', '+235 66 20 30 45', 'abousalam@transfert.td', 'ACTIVE', 500000, timestamp, timestamp);
  insertAgency.run('AG-NDJ-05', 'Abou Hamama', ndj, 'N\'Djaména', 'Quartier Goudi', '+235 66 20 30 46', 'abouhamama@transfert.td', 'ACTIVE', 500000, timestamp, timestamp);
  insertAgency.run('AG-NDJ-06', 'Sonex', ndj, 'N\'Djaména', 'Quartier Wadata', '+235 66 20 30 47', 'sonex@transfert.td', 'ACTIVE', 500000, timestamp, timestamp);
  insertAgency.run('AG-NDJ-07', 'Lonoudji', ndj, 'N\'Djaména', 'Quartier Moursal', '+235 66 20 30 48', 'lonoudji@transfert.td', 'ACTIVE', 500000, timestamp, timestamp);
  insertAgency.run('AG-NDJ-08', 'La Vérité', ndj, 'N\'Djaména', 'Quartier Ambassat', '+235 66 20 30 49', 'laverite@transfert.td', 'ACTIVE', 500000, timestamp, timestamp);
  const pid = (name) => provinceId(name);
  const chefLieus = [
    ['AG-MOU-02', 'Agence Kélo', 'Logone-Occidental', 'Kélo', 'Centre-ville'],
    ['AG-LOG-01', 'Agence Doba', 'Logone-Oriental', 'Doba', 'Quartier Doba'],
    ['AG-BTH-01', 'Agence Ati', 'Batha', 'Ati', 'Centre-ville'],
    ['AG-BOR-01', 'Agence Faya-Largeau', 'Borkou', 'Faya-Largeau', 'Centre-ville'],
    ['AG-CBG-01', 'Agence Massenya', 'Chari-Baguirmi', 'Massenya', 'Centre-ville'],
    ['AG-EES-01', 'Agence Amdjarass', 'Ennedi-Est', 'Amdjarass', 'Centre-ville'],
    ['AG-EEO-01', 'Agence Fada', 'Ennedi-Ouest', 'Fada', 'Centre-ville'],
    ['AG-GUE-01', 'Agence Mongo', 'Guéra', 'Mongo', 'Centre-ville'],
    ['AG-HJL-01', 'Agence Massakory', 'Hadjer-Lamis', 'Massakory', 'Centre-ville'],
    ['AG-KAN-01', 'Agence Mao', 'Kanem', 'Mao', 'Centre-ville'],
    ['AG-LAC-01', 'Agence Bol', 'Lac', 'Bol', 'Centre-ville'],
    ['AG-MAN-01', 'Agence Koumra', 'Mandoul', 'Koumra', 'Centre-ville'],
    ['AG-MKE-01', 'Agence Bongor', 'Mayo-Kebbi-Est', 'Bongor', 'Centre-ville'],
    ['AG-MKO-01', 'Agence Pala', 'Mayo-Kebbi-Ouest', 'Pala', 'Centre-ville'],
    ['AG-MOC-01', 'Agence Sarh', 'Moyen-Chari', 'Sarh', 'Centre-ville'],
    ['AG-SAL-01', 'Agence Am Timan', 'Salamat', 'Am Timan', 'Centre-ville'],
    ['AG-SIL-01', 'Agence Goz Beïda', 'Sila', 'Goz Beïda', 'Centre-ville'],
    ['AG-TAN-01', 'Agence Laï', 'Tandjilé', 'Laï', 'Centre-ville'],
    ['AG-TIB-01', 'Agence Bardaï', 'Tibesti', 'Bardaï', 'Centre-ville'],
    ['AG-WAF-01', 'Agence Biltine', 'Wadi-Fira', 'Biltine', 'Centre-ville'],
    ['AG-BEG-01', 'Agence Moussoro', 'Barh El Gazel', 'Moussoro', 'Centre-ville']
  ];
  chefLieus.forEach(([code, name, provinceName, city, address], index) => {
    insertAgency.run(code, name, pid(provinceName), city, address, `+235 66 30 ${String(10 + index).padStart(2, '0')} 00`, `${city.toLowerCase().replace(/[^a-z]/g, '')}@transfert.td`, 'ACTIVE', 500000, timestamp, timestamp);
  });

  const insertUser = db.prepare(`INSERT OR IGNORE INTO users(full_name,identifier,email,phone,role,agency_id,province_id,status,kyc_status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const agency = (code) => db.prepare('SELECT id FROM agencies WHERE code = ?').get(code)?.id;
  insertUser.run('Administrateur', 'admin@transfert.td', 'admin@transfert.td', null, 'ADMIN', null, ndj, 'ACTIVE', 'VERIFIED', timestamp, timestamp);
  insertUser.run('Responsable N\'Djaména', 'manager.ndj@transfert.td', 'manager.ndj@transfert.td', null, 'AGENCY_MANAGER', agency('AG-NDJ-01'), ndj, 'ACTIVE', 'VERIFIED', timestamp, timestamp);
  insertUser.run('Agent N\'Djaména', 'agent.ndj@transfert.td', 'agent.ndj@transfert.td', null, 'AGENT', agency('AG-NDJ-01'), ndj, 'ACTIVE', 'VERIFIED', timestamp, timestamp);
  insertUser.run('Agent Moundou', 'agent.mou@transfert.td', 'agent.mou@transfert.td', null, 'AGENT', agency('AG-MOU-01'), log, 'ACTIVE', 'VERIFIED', timestamp, timestamp);
  insertUser.run('Responsable provincial Ouaddaï', 'province.oua@transfert.td', 'province.oua@transfert.td', null, 'PROVINCE_MANAGER', null, oua, 'ACTIVE', 'VERIFIED', timestamp, timestamp);

  const managerId = db.prepare('SELECT id FROM users WHERE identifier = ?').get('manager.ndj@transfert.td')?.id;
  if (managerId) db.prepare('UPDATE agencies SET manager_user_id = ? WHERE code = ?').run(managerId, 'AG-NDJ-01');

  const insertClient = db.prepare(`INSERT OR IGNORE INTO clients(full_name,phone,email,national_id,address,province_id,kyc_status,risk_level,status,created_by_user_id,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  const adminId = db.prepare('SELECT id FROM users WHERE identifier = ?').get('admin@transfert.td')?.id;
  insertClient.run('Client Démo Expéditeur', '+235660000001', 'expediteur@exemple.td', 'NDJ-000001', 'N\'Djaména', ndj, 'VERIFIED', 'LOW', 'ACTIVE', adminId, timestamp, timestamp);
  insertClient.run('Client Démo Bénéficiaire', '+235660000002', 'beneficiaire@exemple.td', 'MOU-000002', 'Moundou', log, 'VERIFIED', 'LOW', 'ACTIVE', adminId, timestamp, timestamp);

  const businessDate = timestamp.slice(0, 10);
  const hasOpenRegister = db.prepare(`SELECT COUNT(*) AS count FROM cash_registers WHERE agency_id = ? AND status = 'OPEN'`);
  const insertRegister = db.prepare(`INSERT INTO cash_registers(agency_id,business_date,status,opening_balance,opened_by_user_id,opened_at,created_at)
    VALUES (?,?,?,?,?,?,?)`);
  const allAgencies = db.prepare(`SELECT code FROM agencies WHERE status = 'ACTIVE'`).all();
  for (const { code: agencyCode } of allAgencies) {
    const agencyRow = db.prepare('SELECT id FROM agencies WHERE code = ?').get(agencyCode);
    if (agencyRow && !hasOpenRegister.get(agencyRow.id).count) {
      insertRegister.run(agencyRow.id, businessDate, 'OPEN', 10000000, adminId, timestamp, timestamp);
    }
  }
}

export function getSetting(key, fallback = null) {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? fallback;
}

export function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}

export function audit({ actorUserId = null, action, entityType, entityId = null, details = null, ip = null }) {
  db.prepare(`INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,details,ip_address,created_at)
    VALUES (?,?,?,?,?,?,?)`).run(actorUserId, action, entityType, entityId ? String(entityId) : null, details ? JSON.stringify(details) : null, ip, now());
}

export function notifyUser({ userId, type, title, message, relatedType = null, relatedId = null, channel = 'IN_APP' }) {
  if (!userId) return;
  db.prepare(`INSERT INTO notifications(user_id,channel,type,title,message,status,related_type,related_id,created_at)
    VALUES (?,?,?,?,?,'SENT',?,?,?)`).run(userId, channel, type, title, message, relatedType, relatedId ? String(relatedId) : null, now());
}

export function uid() {
  return crypto.randomUUID();
}
