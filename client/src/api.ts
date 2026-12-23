export type User = {
  id: number;
  fullName: string;
  identifier: string;
  email: string | null;
  phone: string | null;
  role: 'ADMIN' | 'PROVINCE_MANAGER' | 'AGENCY_MANAGER' | 'AGENT' | 'CUSTOMER';
  agencyId: number | null;
  provinceId: number | null;
  clientId: number | null;
  status: string;
  kycStatus: string;
  lastLoginAt: string | null;
};

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    credentials: 'include',
    headers: {
      ...(options.body && !(options.body instanceof FormData) ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {})
    },
    ...options
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) throw new ApiError(data.error || 'Erreur réseau', response.status, data.details);
  return data as T;
}

export function formatXaf(value: number | string | null | undefined) {
  const n = Number(value || 0);
  return `${new Intl.NumberFormat('fr-FR').format(n)} XAF`;
}

export function formatDate(value: string | null | undefined) {
  if (!value) return '—';
  return new Date(value).toLocaleString('fr-FR');
}

export const roleLabels: Record<User['role'], string> = {
  ADMIN: 'Administrateur',
  PROVINCE_MANAGER: 'Responsable provincial',
  AGENCY_MANAGER: 'Responsable agence',
  AGENT: 'Agent',
  CUSTOMER: 'Client'
};
