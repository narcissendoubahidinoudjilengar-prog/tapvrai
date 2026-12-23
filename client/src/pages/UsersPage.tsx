import { FormEvent, useEffect, useState } from 'react';
import { api, formatDate, roleLabels } from '../api';
import { useAuth } from '../AuthContext';

const empty = { fullName: '', identifier: '', role: 'AGENT', agencyId: '', provinceId: '', status: 'ACTIVE', birthDate: '', adultConfirmed: false };

export default function UsersPage() {
  const { user } = useAuth();
  const canCreate = ['ADMIN','PROVINCE_MANAGER'].includes(user?.role || '');
  const [users, setUsers] = useState<any[]>([]);
  const [agencies, setAgencies] = useState<any[]>([]);
  const [provinces, setProvinces] = useState<any[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(empty);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const load = async () => {
    const [u, a, p] = await Promise.all([api('/admin/users'), api('/agencies'), api('/agencies/provinces')]);
    setUsers(u.users); setAgencies(a.agencies); setProvinces(p.provinces);
  };
  useEffect(() => { load().catch((e) => setMessage({ type: 'error', text: e.message })); }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.birthDate || !form.adultConfirmed) {
      setMessage({ type: 'error', text: 'Date de naissance et confirmation du caractère majeur sont obligatoires.' });
      return;
    }
    try {
      await api('/admin/users', { method: 'POST', body: JSON.stringify({ ...form, agencyId: form.agencyId ? Number(form.agencyId) : null, provinceId: form.provinceId ? Number(form.provinceId) : null, adultConfirmed: true }) });
      setShowForm(false); setForm(empty); setMessage({ type: 'success', text: 'Utilisateur créé. Il pourra se connecter par code OTP.' }); await load();
    } catch (e: any) { setMessage({ type: 'error', text: e.message }); }
  };

  const toggleStatus = async (u: any) => {
    try {
      await api(`/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ status: u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' }) });
      await load();
    } catch (e: any) { setMessage({ type: 'error', text: e.message }); }
  };

  return (
    <div>
      <div className="page-header"><div><h1>Utilisateurs et rôles</h1><p>Comptes, habilitations et périmètres d’accès.</p></div>{canCreate && <button onClick={() => setShowForm(true)}>Nouvel utilisateur</button>}</div>
      {message && <div className={`alert ${message.type}`}>{message.text}</div>}
      <section className="panel">
        <div className="table-wrap"><table>
          <thead><tr><th>Utilisateur</th><th>Identifiant</th><th>Rôle</th><th>Agence</th><th>Province</th><th>Statut</th><th>KYC</th><th>Dernière connexion</th><th></th></tr></thead>
          <tbody>
            {users.map((u) => <tr key={u.id}><td>{u.fullName}</td><td>{u.identifier}</td><td>{roleLabels[u.role as keyof typeof roleLabels] || u.role}</td><td>{u.agencyName || '—'}</td><td>{u.provinceName || '—'}</td><td>{u.status}</td><td>{u.kycStatus}</td><td>{formatDate(u.lastLoginAt)}</td><td>{canCreate && <button className="secondary" onClick={() => toggleStatus(u)}>{u.status === 'ACTIVE' ? 'Suspendre' : 'Activer'}</button>}</td></tr>)}
          </tbody>
        </table></div>
      </section>
      {showForm && <div className="modal-backdrop" onClick={() => setShowForm(false)}>
        <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
          <h2>Nouvel utilisateur</h2>
          <label>Nom complet</label><input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
          <label>Email ou téléphone</label><input value={form.identifier} onChange={(e) => setForm({ ...form, identifier: e.target.value })} required />
          <label>Rôle</label><select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT','CUSTOMER'].map((r) => <option key={r} value={r}>{roleLabels[r as keyof typeof roleLabels]}</option>)}</select>
          {['AGENCY_MANAGER','AGENT'].includes(form.role) && <><label>Agence</label><select value={form.agencyId} onChange={(e) => setForm({ ...form, agencyId: e.target.value })} required><option value="">Sélectionner</option>{agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></>}
          <label>Province</label><select value={form.provinceId} onChange={(e) => setForm({ ...form, provinceId: e.target.value })}><option value="">—</option>{provinces.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <label>Date de naissance</label><input type="date" value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} required />
          <label className="checkbox-label"><input type="checkbox" checked={form.adultConfirmed} onChange={(e) => setForm({ ...form, adultConfirmed: e.target.checked })} required /><span>Je confirme que cet utilisateur a au moins 18 ans.</span></label>
          <div className="modal-actions"><button type="button" className="secondary" onClick={() => setShowForm(false)}>Annuler</button><button>Créer</button></div>
        </form>
      </div>}
    </div>
  );
}
