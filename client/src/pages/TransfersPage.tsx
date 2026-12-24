import { FormEvent, useEffect, useMemo, useState } from 'react';
import { api, formatDate, formatXaf } from '../api';
import { useAuth } from '../AuthContext';
import { StatusBadge } from './Dashboard';

const emptyForm = { senderClientId: '', receiverClientId: '', receiverName: '', receiverPhone: '', amount: '', sendingAgencyId: '', payingAgencyId: '', paymentMethod: 'AGENCY_CASH', paymentReference: '' };

export default function TransfersPage() {
  const { user } = useAuth();
  const staff = ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT'].includes(user?.role || '');
  const canCreate = !!user?.role;
  const canPay = ['ADMIN','AGENCY_MANAGER','AGENT'].includes(user?.role || '');
  const canCancel = ['ADMIN','AGENCY_MANAGER'].includes(user?.role || '');

  const [transfers, setTransfers] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [agencies, setAgencies] = useState<any[]>([]);
  const [filters, setFilters] = useState({ search: '', status: '', from: '', to: '', agencyId: '' });
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [preview, setPreview] = useState<any>(null);
  const [created, setCreated] = useState<any>(null);
  const [selected, setSelected] = useState<any>(null);
  const [payForm, setPayForm] = useState({ withdrawalCode: '', receiverClientId: '' });
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => value && params.set(key, value));
    const data = await api<{ transfers: any[] }>(`/transfers?${params}`);
    setTransfers(data.transfers);
  };

  useEffect(() => { load().catch((e) => setMessage({ type: 'error', text: e.message })); }, [filters]);
  useEffect(() => {
    api('/clients').then((d) => setClients(d.clients.filter((c: any) => c.status === 'ACTIVE'))).catch(() => {});
    api('/agencies?all=true').then((d) => setAgencies(d.agencies)).catch(() => api('/agencies').then((d) => setAgencies(d.agencies)));
  }, []);

  useEffect(() => {
    if (!form.amount) { setPreview(null); return; }
    const timer = setTimeout(() => {
      api(`/transfers/fee-preview?amount=${form.amount}`).then(setPreview).catch(() => setPreview(null));
    }, 250);
    return () => clearTimeout(timer);
  }, [form.amount]);

  const verifiedClients = useMemo(() => clients.filter((c) => c.kycStatus === 'VERIFIED'), [clients]);

  const create = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage(null);
    try {
      const idempotencyKey = crypto.randomUUID();
      const payload: any = { amount: Number(form.amount), sendingAgencyId: Number(form.sendingAgencyId), payingAgencyId: Number(form.payingAgencyId), paymentMethod: form.paymentMethod, paymentReference: form.paymentReference };
      if (staff) {
        payload.senderClientId = Number(form.senderClientId);
        payload.receiverClientId = Number(form.receiverClientId);
      } else {
        payload.receiverName = form.receiverName;
        payload.receiverPhone = form.receiverPhone;
      }
      const data = await api('/transfers', { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(payload) });
      setCreated(data);
      setShowCreate(false);
      setForm(emptyForm);
      await load();
    } catch (error: any) { setMessage({ type: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  const openDetail = (transfer: any) => {
    setSelected(transfer);
    setPayForm({ withdrawalCode: '', receiverClientId: transfer.receiverClient?.id ? String(transfer.receiverClient.id) : '' });
  };

  const pay = async (event: FormEvent) => {
    event.preventDefault(); if (!selected) return;
    setBusy(true); setMessage(null);
    try {
      await api(`/transfers/${selected.publicRef}/pay`, { method: 'POST', body: JSON.stringify({ withdrawalCode: payForm.withdrawalCode, receiverClientId: Number(payForm.receiverClientId) }) });
      setMessage({ type: 'success', text: 'Transfert payé avec succès.' });
      await load();
      const refreshed = await api(`/transfers/${selected.publicRef}`);
      setSelected(refreshed.transfer);
    } catch (error: any) { setMessage({ type: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  const cancel = async () => {
    if (!selected || !window.confirm('Annuler et rembourser ce transfert ?')) return;
    setBusy(true); setMessage(null);
    try {
      await api(`/transfers/${selected.publicRef}/cancel`, { method: 'POST' });
      setMessage({ type: 'success', text: 'Transfert remboursé.' });
      await load();
      setSelected(null);
    } catch (error: any) { setMessage({ type: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  return (
    <div>
      <div className="page-header">
        <div><h1>Transferts</h1><p>Création, suivi et paiement des transferts nationaux.</p></div>
        {canCreate && <button onClick={() => setShowCreate(true)}>Nouveau transfert</button>}
      </div>
      {message && <div className={`alert ${message.type}`}>{message.text}</div>}
      {created && <div className="notice">Transfert <strong>{created.transfer.publicRef}</strong> créé. Code de retrait à communiquer au bénéficiaire : <strong>{created.withdrawalCode}</strong></div>}

      <section className="panel filters">
        <input placeholder="Référence, nom ou téléphone" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} />
        <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
          <option value="">Tous les statuts</option>
          {['AVAILABLE','PAID','REFUNDED','CANCELLED','EXPIRED','BLOCKED','PENDING_VALIDATION','DRAFT'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        <input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        <select value={filters.agencyId} onChange={(e) => setFilters({ ...filters, agencyId: e.target.value })}>
          <option value="">Toutes agences</option>
          {agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </section>

      <section className="panel">
        <div className="table-wrap"><table>
          <thead><tr><th>Référence</th><th>Expéditeur</th><th>Bénéficiaire</th><th>Route</th><th>Montant</th><th>Statut</th><th>Date</th><th></th></tr></thead>
          <tbody>
            {transfers.map((t) => (
              <tr key={t.id}>
                <td>{t.publicRef}<br /><small>{formatDate(t.createdAt)}</small></td>
                <td>{t.senderClient?.fullName}<br /><small>{t.senderClient?.phone}</small></td>
                <td>{t.receiverClient?.fullName}<br /><small>{t.receiverClient?.phone}</small></td>
                <td>{t.sendingAgency?.city} → {t.payingAgency?.city}</td>
                <td>{formatXaf(t.amount)}<br /><small>frais {formatXaf(t.fee)}</small></td>
                <td><StatusBadge status={t.status} /></td>
                <td>{formatDate(t.createdAt)}</td>
                <td><button className="secondary" onClick={() => openDetail(t)}>Détail</button></td>
              </tr>
            ))}
            {!transfers.length && <tr><td colSpan={8} className="empty">Aucun transfert trouvé.</td></tr>}
          </tbody>
        </table></div>
      </section>

      {showCreate && <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
        <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={create}>
          <h2>Nouveau transfert</h2>
          {staff ? <>
            <label>Expéditeur</label>
            <select value={form.senderClientId} onChange={(e) => setForm({ ...form, senderClientId: e.target.value })} required>
              <option value="">Sélectionner</option>
              {verifiedClients.map((c) => <option key={c.id} value={c.id}>{c.fullName} — {c.phone}</option>)}
            </select>
            <label>Bénéficiaire</label>
            <select value={form.receiverClientId} onChange={(e) => setForm({ ...form, receiverClientId: e.target.value })} required>
              <option value="">Sélectionner</option>
              {verifiedClients.map((c) => <option key={c.id} value={c.id}>{c.fullName} — {c.phone}</option>)}
            </select>
          </> : <>
            <div className="notice">Expéditeur : <strong>{user?.fullName}</strong> (votre compte)</div>
            <label>Nom du bénéficiaire</label>
            <input value={form.receiverName} onChange={(e) => setForm({ ...form, receiverName: e.target.value })} placeholder="Nom complet" />
            <label>Téléphone du bénéficiaire</label>
            <input value={form.receiverPhone} onChange={(e) => setForm({ ...form, receiverPhone: e.target.value })} placeholder="+235..." required />
          </>}
          <label>Montant (XAF)</label>
          <input type="number" min="100" step="1" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
          {preview && <div className="notice">Frais : {formatXaf(preview.fee)} — Total encaissé : {formatXaf(preview.total)}</div>}
          <label>Agence d’envoi</label>
          <select value={form.sendingAgencyId} onChange={(e) => setForm({ ...form, sendingAgencyId: e.target.value })} required>
            <option value="">Sélectionner</option>
            {agencies.map((a) => <option key={a.id} value={a.id}>{a.name} — {a.city}</option>)}
          </select>
          <label>Agence de paiement</label>
          <select value={form.payingAgencyId} onChange={(e) => setForm({ ...form, payingAgencyId: e.target.value })} required>
            <option value="">Sélectionner</option>
            {agencies.map((a) => <option key={a.id} value={a.id}>{a.name} — {a.city}</option>)}
          </select>
          <label>Moyen de paiement / retrait</label>
          <select value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value, paymentReference: '' })}>
            <option value="AGENCY_CASH">Espèces en agence</option>
            <option value="AIRTEL_MONEY">Airtel Money</option>
            <option value="MOOV_MONEY">Moov Money</option>
            <option value="BANK_CARD">Carte bancaire</option>
          </select>
          {form.paymentMethod !== 'AGENCY_CASH' && <>
            <label>{form.paymentMethod === 'BANK_CARD' ? 'Numéro de carte bancaire' : 'Numéro Mobile Money'}</label>
            <input value={form.paymentReference} onChange={(e) => setForm({ ...form, paymentReference: e.target.value })} placeholder={form.paymentMethod === 'BANK_CARD' ? '4242 4242 4242 4242' : '+235...'} required />
            {form.paymentMethod === 'BANK_CARD' && <div className="notice">Par sécurité, seuls les 4 derniers chiffres de la carte sont conservés.</div>}
          </>}
          <div className="modal-actions"><button type="button" className="secondary" onClick={() => setShowCreate(false)}>Annuler</button><button disabled={busy}>Créer</button></div>
        </form>
      </div>}

      {selected && <div className="modal-backdrop" onClick={() => setSelected(null)}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <h2>Transfert {selected.publicRef}</h2>
          <div className="detail-grid">
            <div><span>Statut</span><strong><StatusBadge status={selected.status} /></strong></div>
            <div><span>Montant</span><strong>{formatXaf(selected.amount)}</strong></div>
            <div><span>Frais</span><strong>{formatXaf(selected.fee)}</strong></div>
            <div><span>Total</span><strong>{formatXaf(selected.total)}</strong></div>
            <div><span>Paiement</span><strong>{selected.paymentMethod === 'AIRTEL_MONEY' ? 'Airtel Money' : selected.paymentMethod === 'MOOV_MONEY' ? 'Moov Money' : selected.paymentMethod === 'BANK_CARD' ? 'Carte bancaire' : 'Espèces agence'}{selected.paymentReference ? ` — ${selected.paymentReference}` : ''}</strong></div>
            <div><span>Expéditeur</span><strong>{selected.senderClient?.fullName}</strong></div>
            <div><span>Bénéficiaire</span><strong>{selected.receiverClient?.fullName} — {selected.receiverClient?.phone}</strong></div>
            <div><span>Envoi</span><strong>{selected.sendingAgency?.name}</strong></div>
            <div><span>Paiement</span><strong>{selected.payingAgency?.name}</strong></div>
            <div><span>Expire le</span><strong>{formatDate(selected.expiresAt)}</strong></div>
            <div><span>Code expire le</span><strong>{formatDate(selected.codeExpiresAt)}</strong></div>
          </div>
          {selected.status === 'AVAILABLE' && canPay && <form onSubmit={pay} className="pay-form">
            <label>Confirmer l’identité du bénéficiaire</label>
            <select value={payForm.receiverClientId} onChange={(e) => setPayForm({ ...payForm, receiverClientId: e.target.value })} required>
              <option value="">Sélectionner le client présent</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.fullName} — {c.phone}</option>)}
            </select>
            <label>Code de retrait</label>
            <input value={payForm.withdrawalCode} onChange={(e) => setPayForm({ ...payForm, withdrawalCode: e.target.value.replace(/\D/g, '').slice(0, 10) })} placeholder="Code à 8 chiffres" required />
            <button disabled={busy}>Valider le paiement</button>
          </form>}
          {selected.status === 'AVAILABLE' && canCancel && <button className="danger" onClick={cancel}>Annuler / rembourser</button>}
          <h3>Historique</h3>
          <ul className="timeline">
            {(selected.events || []).map((e: any) => <li key={e.id}><strong>{e.type}</strong> — {e.from || '—'} → {e.to || '—'} <small>{formatDate(e.createdAt)}</small></li>)}
          </ul>
          <div className="modal-actions"><button className="secondary" onClick={() => setSelected(null)}>Fermer</button></div>
        </div>
      </div>}
    </div>
  );
}
