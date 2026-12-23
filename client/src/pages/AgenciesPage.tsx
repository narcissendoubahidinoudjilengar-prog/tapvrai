import { FormEvent, useEffect, useState } from 'react';
import { api, formatXaf } from '../api';
import { useAuth } from '../AuthContext';

const empty = { code: '', name: '', provinceId: '', city: '', address: '', phone: '', email: '', cashAlertThreshold: '100000', status: 'ACTIVE' };

export default function AgenciesPage() {
  const { user } = useAuth();
  const canManage = ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER'].includes(user?.role || '');
  const [agencies, setAgencies] = useState<any[]>([]);
  const [provinces, setProvinces] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState(empty);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const load = async () => {
    const data = await api<{ agencies: any[] }>(`/agencies?search=${encodeURIComponent(search)}`);
    setAgencies(data.agencies);
  };
  useEffect(() => { load().catch((e) => setMessage({ type: 'error', text: e.message })); }, [search]);
  useEffect(() => { api('/agencies/provinces').then((d) => setProvinces(d.provinces)).catch(() => {}); }, []);

  const openCreate = () => { setEditing(null); setForm(empty); setShowForm(true); };
  const openEdit = (a: any) => { setEditing(a); setForm({ code: a.code, name: a.name, provinceId: String(a.provinceId), city: a.city, address: a.address || '', phone: a.phone || '', email: a.email || '', cashAlertThreshold: String(a.cashAlertThreshold), status: a.status }); setShowForm(true); };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const payload = { ...form, provinceId: Number(form.provinceId), cashAlertThreshold: Number(form.cashAlertThreshold), managerUserId: editing?.managerUserId || null };
      if (editing) await api(`/agencies/${editing.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      else await api('/agencies', { method: 'POST', body: JSON.stringify(payload) });
      setShowForm(false); setMessage({ type: 'success', text: 'Agence enregistrée.' }); await load();
    } catch (error: any) { setMessage({ type: 'error', text: error.message }); }
  };

  return (
    <div>
      <div className="page-header"><div><h1>Agences et points de service</h1><p>Réseau, rattachement provincial et indicateurs de caisse.</p></div>{canManage && <button onClick={openCreate}>Nouvelle agence</button>}</div>
      {message && <div className={`alert ${message.type}`}>{message.text}</div>}
      <section className="panel filters"><input placeholder="Nom, code, ville ou province" value={search} onChange={(e) => setSearch(e.target.value)} /></section>
      <section className="panel">
        <div className="table-wrap"><table>
          <thead><tr><th>Agence</th><th>Province</th><th>Ville</th><th>Responsable</th><th>Caisse</th><th>Solde</th><th>Statut</th><th></th></tr></thead>
          <tbody>
            {agencies.map((a) => (
              <tr key={a.id}>
                <td>{a.name}<br /><small>{a.code}</small></td><td>{a.provinceName}</td><td>{a.city}</td><td>{a.managerName || '—'}</td>
                <td>{formatXaf(a.cashAlertThreshold)} seuil</td><td>{formatXaf(a.cashBalance)}</td><td>{a.status}</td>
                <td>{canManage && <button className="secondary" onClick={() => openEdit(a)}>Modifier</button>}</td>
              </tr>
            ))}
            {!agencies.length && <tr><td colSpan={8} className="empty">Aucune agence.</td></tr>}
          </tbody>
        </table></div>
      </section>
      {showForm && <div className="modal-backdrop" onClick={() => setShowForm(false)}>
        <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
          <h2>{editing ? 'Modifier l’agence' : 'Nouvelle agence'}</h2>
          <label>Code</label><input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} required disabled={Boolean(editing)} />
          <label>Nom</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <label>Province</label><select value={form.provinceId} onChange={(e) => setForm({ ...form, provinceId: e.target.value })} required><option value="">Sélectionner</option>{provinces.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <label>Ville</label><input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} required />
          <label>Adresse</label><input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <label>Téléphone</label><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <label>Email</label><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <label>Seuil d’alerte liquidité (XAF)</label><input type="number" min="0" value={form.cashAlertThreshold} onChange={(e) => setForm({ ...form, cashAlertThreshold: e.target.value })} />
          <label>Statut</label><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspendue</option></select>
          <div className="modal-actions"><button type="button" className="secondary" onClick={() => setShowForm(false)}>Annuler</button><button>Enregistrer</button></div>
        </form>
      </div>}
    </div>
  );
}
