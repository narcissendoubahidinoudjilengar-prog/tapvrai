import { STAFF_ROLES } from '../middleware/auth.js';
import { db } from '../db/database.js';

export function isStaff(user) {
  return STAFF_ROLES.includes(user.role);
}

export function canAccessAgency(user, agencyId) {
  if (!agencyId) return false;
  if (user.role === 'ADMIN') return true;
  if (user.role === 'AGENCY_MANAGER' || user.role === 'AGENT') return Number(user.agency_id) === Number(agencyId);
  if (user.role === 'PROVINCE_MANAGER') {
    const agency = dbAgencyProvince(agencyId);
    return agency && Number(agency.province_id) === Number(user.province_id);
  }
  return false;
}

function dbAgencyProvince(agencyId) {
  return db.prepare('SELECT province_id FROM agencies WHERE id = ?').get(agencyId);
}

export function agencyScopeSql(user, alias = 'a') {
  if (user.role === 'ADMIN') return { sql: '1=1', params: [] };
  if (user.role === 'PROVINCE_MANAGER') return { sql: `${alias}.province_id = ?`, params: [user.province_id] };
  if (user.role === 'AGENCY_MANAGER' || user.role === 'AGENT') return { sql: `${alias}.id = ?`, params: [user.agency_id] };
  return { sql: '1=0', params: [] };
}

export function transferScopeSql(user, alias = 't') {
  if (user.role === 'ADMIN') return { sql: '1=1', params: [] };
  if (user.role === 'PROVINCE_MANAGER') {
    return {
      sql: `EXISTS (SELECT 1 FROM agencies sa WHERE sa.id = ${alias}.sending_agency_id AND sa.province_id = ?)
         OR EXISTS (SELECT 1 FROM agencies pa WHERE pa.id = ${alias}.paying_agency_id AND pa.province_id = ?)`,
      params: [user.province_id, user.province_id]
    };
  }
  if (user.role === 'AGENCY_MANAGER' || user.role === 'AGENT') {
    return { sql: `(${alias}.sending_agency_id = ? OR ${alias}.paying_agency_id = ?)`, params: [user.agency_id, user.agency_id] };
  }
  return { sql: `${alias}.sender_client_id IN (SELECT id FROM clients WHERE phone = ? OR email = ?) OR ${alias}.receiver_client_id IN (SELECT id FROM clients WHERE phone = ? OR email = ?)`, params: [user.phone || '', user.email || '', user.phone || '', user.email || ''] };
}

export function cashAgencyScopeSql(user, alias = 'cr') {
  if (user.role === 'ADMIN') return { sql: '1=1', params: [] };
  if (user.role === 'PROVINCE_MANAGER') return { sql: `EXISTS (SELECT 1 FROM agencies a WHERE a.id = ${alias}.agency_id AND a.province_id = ?)`, params: [user.province_id] };
  if (user.role === 'AGENCY_MANAGER' || user.role === 'AGENT') return { sql: `${alias}.agency_id = ?`, params: [user.agency_id] };
  return { sql: '1=0', params: [] };
}
