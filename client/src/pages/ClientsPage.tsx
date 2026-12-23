import { FormEvent, useEffect, useState } from 'react';
import { api, formatDate } from '../api';
import { useAuth } from '../AuthContext';

const empty = { fullName: '', phone: '', email: '', nationalId: '', birthDate: '', address: '', provinceId: '', riskLevel: 'LOW' };

export default function ClientsPage() {
  const { user } = useAuth();
  const staff = ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT'].includes(user?.role || '');
  const canEditKyc = ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER'].includes(user?.role || '');
  const [clients, setClients] = useState<any[]>([]);
  const [provinces, setProvinces] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState(empty);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const load = async () => {
    const data = await api<{ clients: any[] }>(`/clients?search=${encodeURIComponent(search)}`);
    setClients(data.clients);
  };

  useEffect(() => { load().catch((e) => setMessage({ type: 'error', text: e.message })); }, [search]);
  useEffect(() => { api('/agencies/provinces').then((d) => setProvinces(d.provinces)).catch(() => {}); }, []);

  const openCreate = () => { setEditing(null); setForm(empty); setShowForm(true); };
  const openEdit = (client: any) => {
    setEditing(client);
    setForm({ fullName: client.fullName, phone: client.phone, email: client.email || '', nationalId: client.nationalId || '', birthDate: client.birthDate || '', address: client.address || '', provinceId: client.provinceId ? String(client.provinceId) : '', riskLevel: client.riskLevel });
    setShowForm(true);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const payload = { ...form, provinceId: form.provinceId ? Number(form.provinceId) : null };
      if (editing) await api(`/clients/${editing.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      else await api('/clients', { method: 'POST', body: JSON.stringify(payload) });
      setShowForm(false); setMessage({ type: 'success', text: editing ? 'Client mis à jour.' : 'Client créé.' });
      await load();
    } catch (error: any) { setMessage({ type: 'error', text: error.message }); }
  };

  const setKyc = async (client: any, kycStatus: string) => {
    try {
      await api(`/clients/${client.id}/kyc`, { method: 'POST', body: JSON.stringify({ kycStatus }) });
      setMessage({ type: 'success', text: 'Statut KYC mis à jour.' });
      await load();
    } catch (error: any) { setMessage({ type: 'error', text: error.message }); }
  };

  return (
    <div>
      <div className="page-header">
        <div><h1>Clients / KYC</h1><p>Fiches clients, vérification d’identité et alertes.</p></div>
        {staff && <button onClick={openCreate}>Nouveau client</button>}
      </div>
      {message && <div className={`alert ${message.type}`}>{message.text}</div>}
      <section className="panel filters"><input placeholder="Nom, téléphone, email ou pièce" value={search} onChange={(e) => setSearch(e.target.value)} /></section>
      <section className="panel">
        <div className="table-wrap"><table>
          <thead><tr><th>Client</th><th>Contact</th><th>Pièce</th><th>Province</th><th>KYC</th><th>Risque</th><th>Statut</th><th>Créé le</th><th></th></tr></thead>
          <tbody>
            {clients.map((c) => (
              <tr key={c.id}>
                <td>{c.fullName}<br /><small>{c.address || ''}</small></td>
                <td>{c.phone}<br /><small>{c.email || ''}</small></td>
                <td>{c.nationalId || '—'}</td>
                <td>{c.provinceName || '—'}</td>
                <td>{c.kycStatus}</td>
                <td>{c.riskLevel}</td>
                <td>{c.status}</td>
                <td>{formatDate(c.createdAt)}</td>
                <td className="row-actions">
                  {staff && <button className="secondary" onClick={() => openEdit(c)}>Modifier</button>}
                  {canEditKyc && c.kycStatus !== 'VERIFIED' && <button onClick={() => setKyc(c, 'VERIFIED')}>Vérifier</button>}
                  {canEditKyc && c.kycStatus !== 'REJECTED' && <button className="danger" onClick={() => setKyc(c, 'REJECTED')}>Rejeter</button>}
                </td>
              </tr>
            ))}
            {!clients.length && <tr><td colSpan={9} className="empty">Aucun client.</td></tr>}
          </tbody>
        </table></div>
      </section>

      {showForm && <div className="modal-backdrop" onClick={() => setShowForm(false)}>
        <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
          <h2>{editing ? 'Modifier le client' : 'Nouveau client'}</h2>
          <label>Nom complet</label><input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
          <label>Téléphone international</label><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required />
          <label>Email</label><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <label>Pièce d’identité</label><input value={form.nationalId} onChange={(e) => setForm({ ...form, nationalId: e.target.value })} />
          <label>Date de naissance</label><input type="date" value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} />
          <label>Adresse</label><input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <label>Province</label>
          <select value={form.provinceId} onChange={(e) => setForm({ ...form, provinceId: e.target.value })}>
            <option value="">—</option>
            {provinces.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <label>Niveau de risque</label>
          <select value={form.riskLevel} onChange={(e) => setForm({ ...form, riskLevel: e.target.value })}>
            <option value="LOW">Faible</option><option value="MEDIUM">Moyen</option><option value="HIGH">Élevé</option>
          </select>
          <div className="modal-actions"><button type="button" className="secondary" onClick={() => setShowForm(false)}>Annuler</button><button>Enregistrer</button></div>
        </form>
      </div>}
    </div>
  );
}
