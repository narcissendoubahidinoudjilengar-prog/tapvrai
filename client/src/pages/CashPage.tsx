import { FormEvent, useEffect, useState } from 'react';
import { api, formatDate, formatXaf } from '../api';
import { useAuth } from '../AuthContext';

export default function CashPage() {
  const { user } = useAuth();
  const canManage = ['ADMIN','AGENCY_MANAGER'].includes(user?.role || '');
  const [summary, setSummary] = useState<any[]>([]);
  const [registers, setRegisters] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [selectedRegister, setSelectedRegister] = useState<any>(null);
  const [openForm, setOpenForm] = useState({ agencyId: '', openingBalance: '0', businessDate: new Date().toISOString().slice(0, 10), notes: '' });
  const [closeForm, setCloseForm] = useState({ countedBalance: '', notes: '' });
  const [movementForm, setMovementForm] = useState({ direction: 'IN', amount: '', reason: '', reference: '' });
  const [internalForm, setInternalForm] = useState({ fromAgencyId: '', toAgencyId: '', amount: '', reason: '' });
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const load = async () => {
    const [s, r] = await Promise.all([api('/cash/summary'), api('/cash/registers')]);
    setSummary(s.summary); setRegisters(r.registers);
  };
  useEffect(() => { load().catch((e) => setMessage({ type: 'error', text: e.message })); }, []);

  const loadMovements = async (register: any) => {
    setSelectedRegister(register);
    const data = await api(`/cash/registers/${register.id}/movements`);
    setMovements(data.movements);
  };

  const openRegister = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await api('/cash/registers/open', { method: 'POST', body: JSON.stringify({ ...openForm, agencyId: Number(openForm.agencyId), openingBalance: Number(openForm.openingBalance) }) });
      setMessage({ type: 'success', text: 'Caisse ouverte.' }); await load();
    } catch (e: any) { setMessage({ type: 'error', text: e.message }); }
  };

  const closeRegister = async (event: FormEvent) => {
    event.preventDefault(); if (!selectedRegister) return;
    try {
      const data = await api(`/cash/registers/${selectedRegister.id}/close`, { method: 'POST', body: JSON.stringify({ countedBalance: Number(closeForm.countedBalance), notes: closeForm.notes }) });
      setMessage({ type: 'success', text: `Caisse clôturée. Écart : ${data.variance} XAF.` }); await load(); setSelectedRegister(null); setMovements([]);
    } catch (e: any) { setMessage({ type: 'error', text: e.message }); }
  };

  const addMovement = async (event: FormEvent) => {
    event.preventDefault(); if (!selectedRegister) return;
    try {
      await api('/cash/movements', { method: 'POST', body: JSON.stringify({ registerId: selectedRegister.id, direction: movementForm.direction, amount: Number(movementForm.amount), reason: movementForm.reason, reference: movementForm.reference, idempotencyKey: crypto.randomUUID() }) });
      setMessage({ type: 'success', text: 'Mouvement enregistré.' }); setMovementForm({ direction: 'IN', amount: '', reason: '', reference: '' }); await loadMovements(selectedRegister); await load();
    } catch (e: any) { setMessage({ type: 'error', text: e.message }); }
  };

  const internalTransfer = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await api('/cash/internal-transfers', { method: 'POST', body: JSON.stringify({ ...internalForm, fromAgencyId: Number(internalForm.fromAgencyId), toAgencyId: Number(internalForm.toAgencyId), amount: Number(internalForm.amount), idempotencyKey: crypto.randomUUID() }) });
      setMessage({ type: 'success', text: 'Transfert interne de caisse effectué.' }); setInternalForm({ fromAgencyId: '', toAgencyId: '', amount: '', reason: '' }); await load();
    } catch (e: any) { setMessage({ type: 'error', text: e.message }); }
  };

  return (
    <div>
      <div className="page-header"><div><h1>Caisses et liquidité</h1><p>Ouverture, mouvements, clôture, rapprochement et alertes.</p></div></div>
      {message && <div className={`alert ${message.type}`}>{message.text}</div>}
      <div className="cards">
        {summary.map((a) => <div className={`card ${a.lowCash ? 'danger-card' : ''}`} key={a.agencyId}><span>{a.name}</span><strong>{formatXaf(a.balance)}</strong><small>{a.registerStatus === 'OPEN' ? 'Caisse ouverte' : 'Caisse fermée'} — seuil {formatXaf(a.threshold)}</small></div>)}
      </div>

      <div className="grid-2">
        <section className="panel">
          <h2>Ouvrir une caisse</h2>
          {canManage && <form onSubmit={openRegister} className="form-grid">
            <label>Agence</label><select value={openForm.agencyId} onChange={(e) => setOpenForm({ ...openForm, agencyId: e.target.value })} required><option value="">Sélectionner</option>{summary.filter((a) => a.registerStatus !== 'OPEN').map((a) => <option key={a.agencyId} value={a.agencyId}>{a.name}</option>)}</select>
            <label>Solde initial (XAF)</label><input type="number" min="0" value={openForm.openingBalance} onChange={(e) => setOpenForm({ ...openForm, openingBalance: e.target.value })} required />
            <label>Date</label><input type="date" value={openForm.businessDate} onChange={(e) => setOpenForm({ ...openForm, businessDate: e.target.value })} />
            <label>Notes</label><input value={openForm.notes} onChange={(e) => setOpenForm({ ...openForm, notes: e.target.value })} />
            <button>Ouvrir</button>
          </form>}
          <h2>Registres</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>Agence</th><th>Date</th><th>Statut</th><th>Ouverture</th><th>Solde système</th><th></th></tr></thead>
            <tbody>{registers.map((r) => <tr key={r.id}><td>{r.agencyName}</td><td>{r.businessDate}</td><td>{r.status}</td><td>{formatXaf(r.openingBalance)}</td><td>{formatXaf(r.balance)}</td><td><button className="secondary" onClick={() => loadMovements(r)}>Mouvements</button></td></tr>)}</tbody>
            {!registers.length && <tr><td colSpan={6} className="empty">Aucun registre.</td></tr>}
          </table></div>
        </section>

        <section className="panel">
          <h2>Transfert interne de caisse</h2>
          {canManage && <form onSubmit={internalTransfer} className="form-grid">
            <label>Agence source</label><select value={internalForm.fromAgencyId} onChange={(e) => setInternalForm({ ...internalForm, fromAgencyId: e.target.value })} required><option value="">Sélectionner</option>{summary.map((a) => <option key={a.agencyId} value={a.agencyId}>{a.name}</option>)}</select>
            <label>Agence destination</label><select value={internalForm.toAgencyId} onChange={(e) => setInternalForm({ ...internalForm, toAgencyId: e.target.value })} required><option value="">Sélectionner</option>{summary.map((a) => <option key={a.agencyId} value={a.agencyId}>{a.name}</option>)}</select>
            <label>Montant</label><input type="number" min="1" value={internalForm.amount} onChange={(e) => setInternalForm({ ...internalForm, amount: e.target.value })} required />
            <label>Motif</label><input value={internalForm.reason} onChange={(e) => setInternalForm({ ...internalForm, reason: e.target.value })} required />
            <button>Transférer</button>
          </form>}

          {selectedRegister && <>
            <h2>Mouvements — {selectedRegister.agencyName}</h2>
            {canManage && selectedRegister.status === 'OPEN' && <form onSubmit={addMovement} className="form-grid">
              <label>Type</label><select value={movementForm.direction} onChange={(e) => setMovementForm({ ...movementForm, direction: e.target.value })}><option value="IN">Entrée</option><option value="OUT">Sortie</option></select>
              <label>Montant</label><input type="number" min="1" value={movementForm.amount} onChange={(e) => setMovementForm({ ...movementForm, amount: e.target.value })} required />
              <label>Motif</label><input value={movementForm.reason} onChange={(e) => setMovementForm({ ...movementForm, reason: e.target.value })} required />
              <label>Référence</label><input value={movementForm.reference} onChange={(e) => setMovementForm({ ...movementForm, reference: e.target.value })} />
              <button>Ajouter</button>
            </form>}
            {canManage && selectedRegister.status === 'OPEN' && <form onSubmit={closeRegister} className="form-grid">
              <label>Espèces comptées (XAF)</label><input type="number" min="0" value={closeForm.countedBalance} onChange={(e) => setCloseForm({ ...closeForm, countedBalance: e.target.value })} required />
              <label>Notes de clôture</label><input value={closeForm.notes} onChange={(e) => setCloseForm({ ...closeForm, notes: e.target.value })} />
              <button className="danger">Clôturer et rapprocher</button>
            </form>}
            <div className="table-wrap"><table>
              <thead><tr><th>Date</th><th>Type</th><th>Sens</th><th>Montant</th><th>Motif</th><th>Agent</th></tr></thead>
              <tbody>{movements.map((m) => <tr key={m.id}><td>{formatDate(m.created_at)}</td><td>{m.type}</td><td>{m.direction}</td><td>{formatXaf(m.amount)}</td><td>{m.reason}<br /><small>{m.reference || ''}</small></td><td>{m.actor_name || '—'}</td></tr>)}
              {!movements.length && <tr><td colSpan={6} className="empty">Aucun mouvement.</td></tr>}</tbody>
            </table></div>
          </>}
        </section>
      </div>
    </div>
  );
}
